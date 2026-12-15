/**
 * Web version controller (DECISIONS §34–35): owns the sign-in state (passkeys, sessions, pairing codes, Access
 * verifier, audit) and follows the `web` preference:
 * - `enabled` → the remote listener (Cloudflare tunnel, `mcp.remote`) also serves the UI through its HTTP hook;
 * - `localPort` (or `ANI_WEB_PORT`, tests: 0 = random) → an extra 127.0.0.1 listener at http://localhost:<port>.
 * Every renderer event is forwarded to signed-in browsers over SSE, so web and desktop stay live in both directions.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { CommandBus } from '../bus/bus';
import type { Db } from '../db/client';
import type { EventHub } from '../events';
import { getMcpController } from '../mcp/controller';
import { setRemoteHttpHook, type RemoteHttpHook } from '../mcp/remote/hook';
import { isLoopbackAddress } from '../mcp/security';
import { getPreference } from '../preferences/read';
import { AccessVerifier, accessConfigured, teamUrl } from './access';
import { WebAuditLog } from './audit';
import { webRequestContext } from './context';
import { createWebHandler, sendHandlerError, type WebHandler, type WebSite } from './handler';
import { PairingCodes, type PairingSource } from './pairing';
import { isRememberedBrowser, PasskeyService } from './passkeys';
import { WEB_SKIPPED_EVENTS } from './policy';
import { WebSessionStore } from './sessions';
import { EventStreams } from './sse';

export interface WebStatus {
  enabled: boolean;
  /** public URL of the web UI through the tunnel (null while remote access is off / not connected) */
  public_url: string | null;
  /** passkey relying party for the public URL */
  rp_id: string | null;
  remote: { enabled: boolean; state: string; error: string | null };
  local: { port: number | null; url: string | null; error: string | null };
  owner_email: string | null;
  access: {
    configured: boolean;
    team_url: string | null;
    aud: string | null;
    last_ok: { email: string; at: string } | null;
    last_error: { reason: string; at: string } | null;
  };
  pairing: { active: boolean; expires_at: string | null; source: PairingSource | null };
  passkeys: Array<{
    id: string;
    device_name: string;
    rp_id: string;
    added_via: string;
    /** passkey, or a browser remembered without one (device cookie) */
    kind: 'passkey' | 'browser';
    created_at: string;
    last_used_at: string | null;
  }>;
  sessions: Array<{
    id: string;
    passkey_id: string;
    device_name: string | null;
    user_agent: string | null;
    ip: string | null;
    access_email: string | null;
    created_at: string;
    last_seen_at: string;
    expires_at: string;
    current: boolean;
  }>;
  /** web clients with a live event stream right now */
  live_clients: number;
}

export interface WebController {
  sync(): Promise<void>;
  status(): WebStatus;
  createPairingCode(source: PairingSource): { code: string; expiresAt: string };
  cancelPairingCode(): void;
  revokeSession(id: string): boolean;
  revokePasskey(id: string): boolean;
  readonly audit: WebAuditLog;
  /** the hook installed on the remote listener while the web version is on */
  readonly remoteHook: RemoteHttpHook;
  readonly handler: WebHandler;
  stop(): Promise<void>;
}

let current: WebController | null = null;
export const setWebController = (c: WebController | null) => void (current = c);
export const getWebController = () => current;

export interface WebControllerOptions {
  db: Db;
  bus: CommandBus;
  events?: EventHub;
  /** built renderer (out/renderer) */
  rendererDir: string;
  userData?: () => string | null;
  /** ANI_WEB_PORT: force the local listener on this port while the web version is on (0 = random) */
  localPortOverride?: number | null;
  fetch?: ConstructorParameters<typeof AccessVerifier>[0];
  now?: () => Date;
  notify?: (title: string, body: string) => void;
  logger?: { warn(m: string, meta?: unknown): void; error(m: string, meta?: unknown): void };
  /** tests: /api/run keep-alive interval (default 15 s) */
  keepAliveMs?: number;
}

/** RP ID for a request host: the configured web hostname when the host is it (or below it), else the host. */
export function rpIdFor(configured: string | null, host: string): string {
  const c = configured?.toLowerCase();
  const h = host.toLowerCase();
  if (c && (h === c || h.endsWith(`.${c}`))) return c;
  return h;
}

export function createWebController(o: WebControllerOptions): WebController {
  const now = o.now ?? (() => new Date());
  const sessions = new WebSessionStore(o.db, now);
  const passkeys = new PasskeyService(o.db, now);
  const pairing = new PairingCodes(() => now().getTime());
  const access = new AccessVerifier(o.fetch, () => now().getTime());
  const audit = new WebAuditLog(o.db, now);
  const streams = new EventStreams((id) => sessions.listActive().some((s) => s.id === id));
  const changed = () => o.events?.emit('web:changed', { at: now().toISOString() });
  const pref = () => getPreference(o.db, 'web');
  /** passkey RP ID source: the web hostname, else the named-tunnel hostname (mcp.remote, e.g. os.example.com) */
  const configuredHost = () => pref().hostname ?? getPreference(o.db, 'mcp.remote').hostname ?? null;

  const handler = createWebHandler({
    bus: o.bus,
    rendererDir: o.rendererDir,
    sessions,
    passkeys,
    pairing,
    access,
    audit,
    streams,
    accessConfig: () => {
      const p = pref();
      return { teamDomain: p.access.teamDomain, aud: p.access.aud, ownerEmail: p.ownerEmail };
    },
    userData: o.userData ?? (() => null),
    onChange: changed,
    ...(o.notify ? { notify: o.notify } : {}),
    now: () => now().getTime(),
    ...(o.keepAliveMs ? { keepAliveMs: o.keepAliveMs } : {}),
  });

  const remoteHook: RemoteHttpHook = async (req, res, ctx) => {
    if (!pref().enabled) return false;
    let url: URL;
    try {
      url = new URL(ctx.publicUrl);
    } catch {
      return false;
    }
    const site: WebSite = {
      origin: url.origin,
      rpId: rpIdFor(configuredHost(), url.hostname),
      secure: url.protocol === 'https:',
      viaTunnel: true,
    };
    try {
      return await handler(req, res, site);
    } catch (err) {
      o.logger?.error('web: request failed', { error: (err as Error).message });
      sendHandlerError(res, err);
      return true;
    }
  };

  // ------------------------------------------------------------------ local listener
  let local: { server: Server; port: number } | null = null;
  let localError: string | null = null;
  let busy: Promise<void> = Promise.resolve();

  function localRequest(req: IncomingMessage, res: ServerResponse) {
    const port = local?.port ?? 0;
    const deny = (status: number, msg: string) => {
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(msg);
    };
    if (!isLoopbackAddress(req.socket.remoteAddress)) return deny(403, 'Forbidden');
    const host = (req.headers.host ?? '').toLowerCase();
    if (host === `127.0.0.1:${port}` || host === `[::1]:${port}`) {
      // passkeys need a domain name: send IP-literal visitors to localhost
      res.writeHead(302, { location: `http://localhost:${port}${req.url ?? '/'}` });
      return void res.end();
    }
    if (host !== `localhost:${port}`) return deny(403, 'Forbidden: unknown host'); // DNS-rebinding guard
    const site: WebSite = {
      origin: `http://localhost:${port}`,
      rpId: 'localhost',
      secure: false,
      viaTunnel: false,
    };
    handler(req, res, site)
      .then((handled) => {
        if (!handled) deny(404, 'Not found');
      })
      .catch((err: unknown) => {
        o.logger?.error('web(local): request failed', { error: (err as Error).message });
        sendHandlerError(res, err);
      });
  }

  async function stopLocal() {
    const l = local;
    local = null;
    if (!l) return;
    await new Promise<void>((resolve) => {
      l.server.close(() => resolve());
      l.server.closeAllConnections();
    });
  }

  async function syncLocal() {
    const p = pref();
    const want = p.enabled ? (o.localPortOverride ?? p.localPort) : null;
    if (want === null || want === undefined) {
      await stopLocal();
      localError = null;
      return;
    }
    if (local && (want === 0 || local.port === want)) return;
    await stopLocal();
    const server = createServer(localRequest);
    server.requestTimeout = 120_000;
    server.headersTimeout = 15_000;
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(want, '127.0.0.1', () => {
          server.off('error', reject);
          resolve();
        });
      });
      const addr = server.address();
      local = { server, port: typeof addr === 'object' && addr ? addr.port : want };
      localError = null;
    } catch (e) {
      localError =
        (e as NodeJS.ErrnoException).code === 'EADDRINUSE'
          ? `Port ${want} is already in use. Pick another one.`
          : `The local web server failed to start: ${(e as Error).message}`;
    }
  }

  async function syncAll() {
    setRemoteHttpHook(pref().enabled ? remoteHook : null);
    if (!pref().enabled) streams.close();
    await syncLocal();
  }

  const offEvents = o.events?.onAny((name, payload) => {
    if (!WEB_SKIPPED_EVENTS.has(name)) streams.broadcast(name, payload);
  });

  const serial = (fn: () => Promise<void>) => (busy = busy.then(fn, fn));

  return {
    audit,
    remoteHook,
    handler,
    sync: () => serial(syncAll),
    status() {
      const p = pref();
      const mcp = getMcpController()?.status().remote ?? null;
      const publicUrl = p.enabled && mcp?.public_url ? mcp.public_url.replace(/\/+$/, '') : null;
      let rp: string | null = null;
      if (publicUrl) rp = rpIdFor(configuredHost(), new URL(publicUrl).hostname);
      const me = webRequestContext()?.sessionId ?? null;
      const pks = passkeys.list();
      const pkName = new Map(pks.map((k) => [k.id, k.deviceName]));
      const cfg = { teamDomain: p.access.teamDomain, aud: p.access.aud, ownerEmail: p.ownerEmail };
      const pair = pairing.status();
      return {
        enabled: p.enabled,
        public_url: publicUrl,
        rp_id: rp,
        remote: { enabled: mcp?.enabled ?? false, state: mcp?.state ?? 'stopped', error: mcp?.error ?? null },
        local: {
          port: local?.port ?? null,
          url: local ? `http://localhost:${local.port}` : null,
          error: localError,
        },
        owner_email: p.ownerEmail,
        access: {
          configured: accessConfigured(cfg),
          team_url: teamUrl(p.access.teamDomain),
          aud: p.access.aud,
          last_ok: access.lastOk,
          last_error: access.lastError,
        },
        pairing: { active: pair.active, expires_at: pair.expiresAt, source: pair.source },
        passkeys: pks.map((k) => ({
          id: k.id,
          device_name: k.deviceName,
          rp_id: k.rpId,
          added_via: k.addedVia,
          kind: isRememberedBrowser(k) ? ('browser' as const) : ('passkey' as const),
          created_at: k.createdAt,
          last_used_at: k.lastUsedAt,
        })),
        sessions: sessions.listActive().map((s) => ({
          id: s.id,
          passkey_id: s.passkeyId,
          device_name: pkName.get(s.passkeyId) ?? null,
          user_agent: s.userAgent,
          ip: s.ip,
          access_email: s.accessEmail,
          created_at: s.createdAt,
          last_seen_at: s.lastSeenAt,
          expires_at: s.expiresAt,
          current: s.id === me,
        })),
        live_clients: streams.size,
      };
    },
    createPairingCode(source) {
      const c = pairing.create(source);
      audit.write({ event: 'pair_code', ok: true, detail: `created (${source})` });
      changed();
      return c;
    },
    cancelPairingCode() {
      pairing.cancel();
      changed();
    },
    revokeSession(id) {
      const ok = sessions.revoke(id);
      if (ok) {
        streams.close(id);
        audit.write({ event: 'session_revoked', ok: true, sessionId: id });
        changed();
      }
      return ok;
    },
    revokePasskey(id) {
      const ok = passkeys.revoke(id);
      if (ok) {
        for (const s of sessions.listActive().filter((x) => x.passkeyId === id)) streams.close(s.id);
        sessions.revokeForPasskey(id);
        audit.write({ event: 'passkey_revoked', ok: true, passkeyId: id });
        changed();
      }
      return ok;
    },
    stop: () =>
      serial(async () => {
        offEvents?.();
        setRemoteHttpHook(null);
        streams.stop();
        await stopLocal();
      }),
  };
}

declare module '@shared/events' {
  interface AniEvents {
    /** web sign-in state changed (pairing, passkeys, sessions, Access result) — Settings → Web access refreshes */
    'web:changed': { at: string };
  }
}
