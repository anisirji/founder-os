/**
 * Starts/stops the MCP servers from the preferences and owns their secrets.
 *
 * Local (SPEC §11): `mcp` ({ enabled, port }, off by default) → 127.0.0.1 listener with the bearer token
 * (safeStorage `mcp.token`, optional 0600 token file for the stdio shim). Tools = the groups enabled in
 * `mcp.groups.local`. `ANI_MCP_PORT` overrides the port (tests: 0 = random free port).
 *
 * Remote (DECISIONS §32): `mcp.remote` ({ enabled, mode, hostname, port, cloudflaredPath }) → a second loopback
 * listener that only serves the MCP path + OAuth 2.1 endpoints, and a Cloudflare tunnel (cloudflared child
 * process) pointing at it. Remote requests need OAuth access tokens or per-device `fos_` access tokens
 * (DECISIONS §36); the local bearer token is never accepted there. Tools = groups in `mcp.groups.remote` ∩ the token's scopes.
 */
import { join } from 'node:path';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import type { CommandBus } from '../bus/bus';
import type { Db } from '../db/client';
import { newId } from '../db/ids';
import type { EventHub } from '../events';
import { getPlatform } from '../platform';
import { getPreference } from '../preferences/read';
import { MCP_TOKEN_SECRET } from './appAdapter';
import { approvalRunCommand } from './approvals';
import { groupMembers, MCP_GROUPS, toolsForGroups, type McpConnection, type McpGroup } from './groups';
import { AccessTokenService } from './remote/accessTokens';
import { groupScopes, OAuthService, scopesToGroups, type ConsentRequest } from './remote/oauth';
import { startRemoteMcpServer, type RemoteServerHandle } from './remote/server';
import { McpPortInUseError, MCP_HOST, startMcpServer, type McpServerHandle } from './server';
import { withServerInfo } from './serverInfo';
import { generateToken, writeTokenFile } from './token';
import { installCloudflared, resolveCloudflared, type ResolvedBinary } from './tunnel/cloudflared';
import { TunnelManager, type SpawnFn, type TunnelBinary, type TunnelStatus } from './tunnel/tunnel';
import type { McpCaller, McpLogger } from './types';

/** safeStorage secrets of the remote MCP. */
export const MCP_OAUTH_KEY_SECRET = 'mcp.oauth_key';
export const MCP_TUNNEL_TOKEN_SECRET = 'mcp.tunnel_token';

export interface McpRemoteStatus {
  enabled: boolean;
  mode: 'quick' | 'named';
  state: TunnelStatus['state'];
  /** public base URL, e.g. https://abc.trycloudflare.com */
  public_url: string | null;
  /** the URL to paste into ChatGPT / Claude: <public_url>/mcp */
  mcp_url: string | null;
  error: string | null;
  restarts: number;
  online_since: string | null;
  listener_port: number | null;
  cloudflared: { found: boolean; source: ResolvedBinary['source'] | null; path: string | null };
  has_tunnel_token: boolean;
  tools: string[];
}

export interface McpStatus {
  enabled: boolean;
  running: boolean;
  configured_port: number;
  port: number | null;
  address: string | null;
  url: string | null;
  error: string | null;
  /** tools visible to local clients right now */
  tools: string[];
  groups: Array<{ id: McpGroup; tools: string[]; local: boolean; remote: boolean }>;
  remote: McpRemoteStatus;
}

export interface McpController {
  sync(): Promise<void>;
  status(): McpStatus;
  regenerateToken(): Promise<void>;
  stop(): Promise<void>;
  /** OAuth authorization server of the remote MCP (consent requests, clients, audit). */
  readonly oauth: OAuthService;
  /** Per-device access tokens for the remote listener (DECISIONS §36). */
  readonly accessTokens: AccessTokenService;
  /** After the Mac wakes up: check the tunnel and reconnect if needed. */
  onResume(): Promise<void>;
  /** Download + verify cloudflared into userData/bin. */
  installCloudflared(): Promise<string>;
}

let current: McpController | null = null;
export const setMcpController = (c: McpController | null) => void (current = c);
export const getMcpController = () => current;

export function tokenFilePath(): string {
  return join(getPlatform().paths.userData, 'mcp-token');
}

type BusCommand = NonNullable<ReturnType<CommandBus['get']>>;

function registryCommands(bus: CommandBus): BusCommand[] {
  return bus
    .list()
    .map((c) => bus.get(c.name))
    .filter((c): c is BusCommand => !!c);
}

/** Group membership of every registered command (core = SPEC §11, jobs = `mcpGroup: 'jobs'`, extended). */
export function mcpGroupMembers(bus: CommandBus): Record<McpGroup, string[]> {
  return groupMembers(registryCommands(bus) as Array<BusCommand & { mcpGroup?: unknown }>);
}

/**
 * The command registry as the MCP servers see it: `exposeToMcp` is decided HERE, centrally, from the tool groups
 * (a command's own flag can neither hide a group tool nor add one outside every group). Which groups are visible
 * is filtered per request (local: `mcp.groups.local`; remote: `mcp.groups.remote` ∩ token scopes).
 */
export function mcpToolCommands(bus: CommandBus) {
  const members = mcpGroupMembers(bus);
  const all = new Set(MCP_GROUPS.flatMap((g) => members[g]));
  return registryCommands(bus).map((c) => ({ ...c, exposeToMcp: all.has(c.name) }));
}

export function enabledGroups(db: Db, conn: McpConnection): McpGroup[] {
  return getPreference(db, 'mcp.groups')[conn];
}

export function ensureToken(): string {
  const secrets = getPlatform().secrets;
  let token = secrets.get(MCP_TOKEN_SECRET);
  if (!token) {
    token = generateToken();
    secrets.set(MCP_TOKEN_SECRET, token);
  }
  return token;
}

function oauthKey(): Buffer {
  const secrets = getPlatform().secrets;
  let key = secrets.get(MCP_OAUTH_KEY_SECRET);
  if (!key) {
    key = randomBytes(32).toString('base64url');
    secrets.set(MCP_OAUTH_KEY_SECRET, key);
  }
  return Buffer.from(key, 'base64url');
}

const INSTRUCTIONS =
  'Founder OS: plans, tasks, check-ins, time reports and the job-search workspace for one person. Bulk changes ' +
  '(apply_schedule or more than 3 entities) and permission widening wait for the owner to approve them in the app.';

export interface McpControllerOptions {
  db: Db;
  bus: CommandBus;
  events?: EventHub;
  version?: string;
  logger?: McpLogger;
  portOverride?: number | null;
  /** Remote listener port override (tests: 0). */
  remotePortOverride?: number | null;
  /** Tests: fake cloudflared binary (null = "not installed"). */
  tunnelBinary?: TunnelBinary | null;
  spawn?: SpawnFn;
  /** Tests: CIMD fetcher. */
  fetchClientMetadata?: (url: string) => Promise<unknown>;
}

export function createMcpController(o: McpControllerOptions): McpController {
  let handle: McpServerHandle | null = null;
  let error: string | null = null;
  let remote: RemoteServerHandle | null = null;
  let remoteKey = '';
  let remoteError: string | null = null;
  let tunnel: TunnelManager | null = null;
  let busy: Promise<void> = Promise.resolve();
  const members = () => mcpGroupMembers(o.bus);
  const remoteScopes = () => groupScopes(enabledGroups(o.db, 'remote'));
  const notifyUi = () => o.events?.emit('mcp:remote', { at: new Date().toISOString() });

  const oauth = new OAuthService({
    db: o.db,
    getKey: oauthKey,
    allowedScopes: remoteScopes,
    ...(o.fetchClientMetadata ? { fetchClientMetadata: o.fetchClientMetadata } : {}),
    onChange: notifyUi,
    onConsentRequest: (req: ConsentRequest) => {
      const p = getPlatform();
      p.notify({
        title: 'Founder OS: approve a remote connection',
        body: `${req.clientName} (${req.redirectHost}) wants to use your tools. Code ${req.displayCode}.`,
        onClick: () => p.showMainWindow('/settings'),
      });
    },
  });

  const accessTokens = new AccessTokenService({
    db: o.db,
    getKey: oauthKey,
    allowedScopes: remoteScopes,
    onChange: notifyUi,
  });

  /** get_server_info: version, connection, client and the caller's own tool groups. */
  const runWithInfo = withServerInfo(approvalRunCommand(o.bus), (caller: McpCaller) => {
    const remoteOn = enabledGroups(o.db, 'remote');
    return {
      app_version: o.version ?? null,
      connection: caller.connection,
      client: caller.clientName ?? null,
      tool_groups:
        caller.connection === 'remote'
          ? scopesToGroups(caller.scopes ?? []).filter((g) => remoteOn.includes(g))
          : enabledGroups(o.db, 'local'),
    };
  });

  const desired = () => {
    const pref = getPreference(o.db, 'mcp');
    return { enabled: pref.enabled, port: o.portOverride ?? pref.port, configured: pref.port };
  };

  async function stopServer() {
    if (!handle) return;
    const h = handle;
    handle = null;
    await h.stop();
  }

  async function syncLocal() {
    const want = desired();
    if (!want.enabled) {
      await stopServer();
      error = null;
      return;
    }
    if (handle && (want.port === 0 || handle.port === want.port)) return;
    await stopServer();
    const token = ensureToken();
    try {
      await writeTokenFile(tokenFilePath(), token).catch(() => undefined);
      handle = await startMcpServer({
        port: want.port,
        getToken: () => getPlatform().secrets.get(MCP_TOKEN_SECRET),
        commands: mcpToolCommands(o.bus),
        runCommand: runWithInfo,
        toolFilter: () => toolsForGroups(members(), enabledGroups(o.db, 'local')),
        newBatchId: () => newId(),
        serverInfo: { name: 'founder-os', ...(o.version ? { version: o.version } : {}) },
        instructions: INSTRUCTIONS,
        ...(o.logger ? { logger: o.logger } : {}),
      });
      error = null;
    } catch (e) {
      error =
        e instanceof McpPortInUseError
          ? `Port ${want.port} is already in use. Pick another port.`
          : `MCP server failed to start: ${(e as Error).message}`;
    }
  }

  // ------------------------------------------------------------------ remote

  const pidFile = () => join(getPlatform().paths.userData, 'cloudflared.pid');

  /** A cloudflared left behind by a crashed app instance would keep the old tunnel open: stop it. */
  function killOrphan() {
    try {
      const pid = Number(readFileSync(pidFile(), 'utf8').trim());
      if (pid > 0) {
        const comm = execFileSync('/bin/ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8' }).trim();
        if (/cloudflared/.test(comm)) process.kill(pid, 'SIGTERM');
      }
    } catch {
      /* no pid file / process gone */
    }
    rmSync(pidFile(), { force: true });
  }

  function binary(): { bin: TunnelBinary | null; resolved: ResolvedBinary | null } {
    if (o.tunnelBinary !== undefined)
      return {
        bin: o.tunnelBinary,
        resolved: o.tunnelBinary ? { path: o.tunnelBinary.command, source: 'preference' } : null,
      };
    const pref = getPreference(o.db, 'mcp.remote');
    const resolved = resolveCloudflared({
      userData: getPlatform().paths.userData,
      preferencePath: pref.cloudflaredPath,
    });
    return { bin: resolved ? { command: resolved.path } : null, resolved };
  }

  async function stopRemote() {
    const t = tunnel;
    tunnel = null;
    if (t) await t.stop();
    rmSync(pidFile(), { force: true });
    const r = remote;
    remote = null;
    remoteKey = '';
    if (r) await r.stop();
  }

  function publicUrl(): string | null {
    const s = tunnel?.status();
    if (!s?.url) return null;
    return s.url.replace(/\/+$/, '');
  }

  async function syncRemote() {
    const pref = getPreference(o.db, 'mcp.remote');
    if (!pref.enabled) {
      await stopRemote();
      remoteError = null;
      return;
    }
    const token = getPlatform().secrets.get(MCP_TUNNEL_TOKEN_SECRET);
    const port = o.remotePortOverride ?? pref.port;
    const key = JSON.stringify([
      pref.mode,
      pref.hostname,
      port,
      pref.cloudflaredPath,
      pref.mode === 'named' ? token : null,
    ]);
    if (remote && tunnel && key === remoteKey) return;
    await stopRemote();
    const { bin } = binary();
    if (!bin) {
      remoteError =
        'cloudflared is not installed. Choose "Install cloudflared" (or install it with Homebrew).';
      return;
    }
    try {
      remote = await startRemoteMcpServer({
        port,
        publicUrl,
        oauth,
        commands: mcpToolCommands(o.bus),
        runCommand: runWithInfo,
        extraBearer: accessTokens.bearerVerifier,
        toolsForScopes: (scopes) => {
          const on = enabledGroups(o.db, 'remote');
          return toolsForGroups(
            members(),
            scopesToGroups(scopes).filter((g) => on.includes(g)),
          );
        },
        newBatchId: () => newId(),
        serverInfo: { name: 'founder-os', ...(o.version ? { version: o.version } : {}) },
        instructions: INSTRUCTIONS,
        ...(o.logger ? { logger: o.logger } : {}),
      });
    } catch (e) {
      remoteError =
        (e as NodeJS.ErrnoException).code === 'EADDRINUSE'
          ? `Remote port ${port} is already in use. Pick another one.`
          : `Remote MCP failed to start: ${(e as Error).message}`;
      return;
    }
    remoteError = null;
    remoteKey = key;
    killOrphan();
    let configPath: string | null = null;
    const userCfg = ['config.yml', 'config.yaml'].some((f) => existsSync(join(homedir(), '.cloudflared', f)));
    if (pref.mode === 'quick' && userCfg && o.tunnelBinary === undefined) {
      // Quick tunnels refuse to run when ~/.cloudflared/config.yml exists: point cloudflared at an empty config.
      configPath = join(getPlatform().paths.userData, 'cloudflared-quick.yml');
      writeFileSync(configPath, '{}\n', { mode: 0o600 });
    }
    tunnel = new TunnelManager({
      binary: bin,
      mode: pref.mode,
      localPort: remote.port,
      hostname: pref.hostname,
      token,
      configPath,
      ...(o.spawn ? { spawn: o.spawn } : {}),
      onStatus: (s) => {
        if (s.pid) {
          try {
            writeFileSync(pidFile(), String(s.pid), { mode: 0o600 });
          } catch {
            /* userData may not exist in tests */
          }
        }
        notifyUi();
      },
    });
    await tunnel.start();
  }

  function remoteStatus(): McpRemoteStatus {
    const pref = getPreference(o.db, 'mcp.remote');
    const t = tunnel?.status();
    const { resolved } = binary();
    const url = t?.url ?? null;
    return {
      enabled: pref.enabled,
      mode: pref.mode,
      state: t?.state ?? (remoteError ? 'error' : 'stopped'),
      public_url: url,
      mcp_url: url ? `${url}/mcp` : null,
      error: remoteError ?? t?.error ?? null,
      restarts: t?.restarts ?? 0,
      online_since: t?.onlineSince ?? null,
      listener_port: remote?.port ?? null,
      cloudflared: { found: !!resolved, source: resolved?.source ?? null, path: resolved?.path ?? null },
      has_tunnel_token:
        getPlatform().secrets.has(MCP_TUNNEL_TOKEN_SECRET) &&
        !getPlatform().secrets.needsReentry?.(MCP_TUNNEL_TOKEN_SECRET),
      tools: [...toolsForGroups(members(), enabledGroups(o.db, 'remote'))],
    };
  }

  const serial = (fn: () => Promise<void>) => (busy = busy.then(fn, fn));

  return {
    oauth,
    accessTokens,
    sync: () =>
      serial(async () => {
        await syncLocal();
        await syncRemote();
      }),
    status() {
      const want = desired();
      const m = members();
      const local = enabledGroups(o.db, 'local');
      const rem = enabledGroups(o.db, 'remote');
      return {
        enabled: want.enabled,
        running: !!handle,
        configured_port: want.configured,
        port: handle?.port ?? null,
        address: handle ? MCP_HOST : null,
        url: handle?.url ?? null,
        error,
        tools: handle?.toolNames ?? [],
        groups: MCP_GROUPS.map((g) => ({
          id: g,
          tools: m[g],
          local: local.includes(g),
          remote: rem.includes(g),
        })),
        remote: remoteStatus(),
      };
    },
    async regenerateToken() {
      const token = generateToken();
      getPlatform().secrets.set(MCP_TOKEN_SECRET, token);
      await writeTokenFile(tokenFilePath(), token).catch(() => undefined);
    },
    onResume: async () => {
      await tunnel?.onResume();
    },
    async installCloudflared() {
      const path = await installCloudflared({ userData: getPlatform().paths.userData });
      notifyUi();
      return path;
    },
    stop: () =>
      serial(async () => {
        await stopServer();
        await stopRemote();
      }),
  };
}

/** Remove the shim token file (e.g. when the token secret is deleted). */
export function removeTokenFile(): void {
  rmSync(tokenFilePath(), { force: true });
}

declare module '@shared/events' {
  interface AniEvents {
    /** remote MCP state changed (tunnel status, consent requests, OAuth clients) */
    'mcp:remote': { at: string };
  }
}
