/**
 * DECISIONS §36: per-device MCP access tokens (`fos_…`) on the remote listener, get_server_info, and the commands
 * behind Settings → MCP → Access tokens.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { defineCommand, type AnyCommand } from '@core/bus/types';
import { mcpAccessTokens } from '@core/db/tables/mcpTokens';
import { mcpRemoteAudit } from '@core/db/tables/mcpRemote';
import { approvalRunCommand } from '@core/mcp/approvals';
import { createMcpController, setMcpController } from '@core/mcp/controller';
import { groupMembers, NEVER_MCP, toolsForGroups, type McpGroup } from '@core/mcp/groups';
import {
  AccessTokenError,
  AccessTokenService,
  isAccessTokenFormat,
  MAX_ACCESS_TOKENS,
} from '@core/mcp/remote/accessTokens';
import { OAuthService, scopesToGroups } from '@core/mcp/remote/oauth';
import { startRemoteMcpServer, type RemoteServerHandle } from '@core/mcp/remote/server';
import { startMcpServer } from '@core/mcp/server';
import { withServerInfo } from '@core/mcp/serverInfo';
import { createTestEnv, expectOk, type TestEnv } from '../../helpers/db';
import { raw, TOKEN, type RawResponse } from './helpers';

vi.setConfig({ testTimeout: 20_000 });

const BASE = 'https://os.example.com';
const HOST = 'os.example.com';
const KEY = Buffer.alloc(32, 9);

const jobsPing = {
  ...defineCommand({
    name: 'test_jobs_ping',
    description: 'jobs group test tool',
    input: z.object({}),
    output: z.object({ pong: z.literal(true) }),
    mutates: false,
    exposeToAi: false,
    run: () => ({ pong: true as const }),
  }),
  mcpGroup: 'jobs',
} as AnyCommand;
/** A mutating jobs tool that always needs the owner's approval (DECISIONS §23). */
const jobsBulk = {
  ...defineCommand({
    name: 'test_jobs_bulk',
    description: 'bulk jobs change',
    input: z.object({ ids: z.array(z.string()) }),
    output: z.object({ n: z.number() }),
    mutates: true,
    confirm: 'always',
    exposeToAi: false,
    run: (_ctx, i) => ({ n: i.ids.length }),
  }),
  mcpGroup: 'jobs',
} as AnyCommand;

let env: TestEnv;
let now: Date;
let remoteGroups: McpGroup[];
let tokens: AccessTokenService;

function makeService(key = KEY) {
  return new AccessTokenService({
    db: env.db,
    getKey: () => key,
    allowedScopes: () => remoteGroups.map((g) => `tools:${g}`),
    now: () => now,
  });
}

beforeEach(() => {
  env = createTestEnv({ extraCommands: [jobsPing, jobsBulk] });
  now = new Date('2026-12-14T10:00:00Z');
  remoteGroups = ['core', 'jobs'];
  tokens = makeService();
});
afterEach(() => {
  setMcpController(null);
  env.close();
});

describe('AccessTokenService', () => {
  it('creates fos_ tokens, stores only an HMAC hash and returns the token once', () => {
    const { token, info } = tokens.create({ name: 'Work laptop', groups: ['jobs'], clientNote: 'Codex CLI' });
    expect(token).toMatch(/^fos_[A-Za-z0-9_-]{43}$/);
    expect(isAccessTokenFormat(token)).toBe(true);
    expect(info).toMatchObject({
      name: 'Work laptop',
      groups: ['jobs'],
      status: 'active',
      expiresAt: null,
      clientNote: 'Codex CLI',
      displayPrefix: token.slice(0, 8),
    });
    const rows = env.db.select().from(mcpAccessTokens).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain(token.slice(8));
    // Listing never shows the token again.
    expect(JSON.stringify(tokens.list())).not.toContain(token.slice(8));
    // Two tokens differ.
    expect(tokens.create({ name: 'B', groups: ['core'] }).token).not.toBe(token);
  });

  it('validates name, groups and expiry; caps the number of active tokens', () => {
    expect(() => tokens.create({ name: ' ', groups: ['core'] })).toThrow(AccessTokenError);
    expect(() => tokens.create({ name: 'x', groups: [] })).toThrow(/tool group/);
    expect(() => tokens.create({ name: 'x', groups: ['core'], expiresAt: '2026-12-13T00:00:00Z' })).toThrow(
      /future/,
    );
    for (let i = 0; i < MAX_ACCESS_TOKENS; i++) tokens.create({ name: `t${i}`, groups: ['core'] });
    expect(() => tokens.create({ name: 'one more', groups: ['core'] })).toThrow(/At most/);
  });

  it('verifies: scopes = token groups ∩ remote groups; wrong, revoked, expired and other-key tokens fail', () => {
    const { token, info } = tokens.create({ name: 'Laptop', groups: ['jobs', 'extended'] });
    const ok = tokens.verify(token, '203.0.113.7');
    expect(ok).toMatchObject({ clientName: 'Laptop (access token)', scopes: ['tools:jobs'] });
    expect(ok!.tokenId).toBe(`fos:${info.id}`);
    remoteGroups = ['core', 'jobs', 'extended'];
    expect(tokens.verify(token, null)!.scopes).toEqual(['tools:jobs', 'tools:extended']);

    expect(tokens.verify(`${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`, null)).toBeNull();
    expect(tokens.verify('fos_short', null)).toBeNull();
    expect(tokens.verify('mcp_at_whatever', null)).toBeNull();
    expect(tokens.bearerVerifier('mcp_at_whatever', { ip: null })).toBeNull();
    // A different HMAC key (rotated) no longer matches.
    expect(makeService(Buffer.alloc(32, 1)).verify(token, null)).toBeNull();

    // Last-used time + IP are recorded.
    const listed = tokens.list().find((t) => t.id === info.id)!;
    expect(listed.lastUsedAt).toBe(now.toISOString());
    expect(listed.lastUsedIp).toBe('203.0.113.7');

    // Expiry.
    const exp = tokens.create({ name: 'Short', groups: ['core'], expiresAt: '2026-12-15T10:00:00Z' });
    expect(tokens.verify(exp.token, null)).not.toBeNull();
    now = new Date('2026-12-15T10:00:00Z');
    expect(tokens.verify(exp.token, null)).toBeNull();
    expect(tokens.list().find((t) => t.id === exp.info.id)!.status).toBe('expired');

    // Revoke.
    expect(tokens.revoke(info.id)).toBe(true);
    expect(tokens.verify(token, null)).toBeNull();
    expect(tokens.list().find((t) => t.id === info.id)!.status).toBe('revoked');
    expect(tokens.revoke('nope')).toBe(false);

    const events = env.db
      .select()
      .from(mcpRemoteAudit)
      .all()
      .map((a) => a.event);
    expect(events).toEqual(expect.arrayContaining(['access_token_created', 'access_token_revoked']));
  });
});

describe('remote listener with fos_ tokens', () => {
  let oauth: OAuthService;
  let server: RemoteServerHandle;

  async function start(rateRules?: Record<string, { limit: number; windowMs: number }>) {
    oauth = new OAuthService({
      db: env.db,
      getKey: () => KEY,
      allowedScopes: () => remoteGroups.map((g) => `tools:${g}`),
      now: () => now,
    });
    const commands = env.bus.list().map((c) => env.bus.get(c.name)! as AnyCommand & { mcpGroup?: unknown });
    const members = groupMembers(commands);
    const exposed = new Set(Object.values(members).flat());
    // Same wiring as the controller.
    const run = withServerInfo(approvalRunCommand(env.bus), (caller) => ({
      app_version: '9.9.9',
      connection: caller.connection,
      client: caller.clientName ?? null,
      tool_groups: scopesToGroups(caller.scopes ?? []).filter((g) => remoteGroups.includes(g)),
    }));
    server = await startRemoteMcpServer({
      port: 0,
      publicUrl: () => BASE,
      oauth,
      commands: commands.map((c) => ({ ...c, exposeToMcp: exposed.has(c.name) })),
      runCommand: run,
      extraBearer: tokens.bearerVerifier,
      toolsForScopes: (scopes) =>
        toolsForGroups(
          members,
          scopesToGroups(scopes).filter((g) => remoteGroups.includes(g)),
        ),
      ...(rateRules ? { rateRules } : {}),
    });
  }
  afterEach(async () => server?.stop());

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed JSON bodies in assertions
  const json = (r: RawResponse) => JSON.parse(r.body) as Record<string, any>;
  const mcp = (token: string | null, body: unknown, headers: Record<string, string> = {}) =>
    raw(server.port, {
      method: 'POST',
      path: '/mcp',
      body,
      headers: { host: HOST, ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    });
  const list = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };
  const call = (name: string, args: unknown = {}) => ({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name, arguments: args },
  });

  it('accepts a valid token, limits tools to its groups, answers get_server_info and audits calls', async () => {
    await start();
    const { token } = tokens.create({ name: 'Codex cloud', groups: ['jobs'] });
    const r = await mcp(token, list, { 'cf-connecting-ip': '198.51.100.4' });
    expect(r.status).toBe(200);
    const names = (json(r).result.tools as Array<{ name: string }>).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['test_jobs_ping', 'get_server_info', 'get_setup_guide']));
    expect(names).not.toContain('get_day_plan'); // core is not in this token's groups

    const info = await mcp(token, call('get_server_info'));
    expect(info.status).toBe(200);
    const data = json(info).result.structuredContent.data;
    expect(data).toMatchObject({
      server: 'founder-os',
      app_version: '9.9.9',
      connection: 'remote',
      client: 'Codex cloud (access token)',
      tool_groups: ['jobs'],
    });
    expect(typeof data.mac_time_zone).toBe('string');
    expect(data.time_zone).toBeTruthy();

    const ping = await mcp(token, call('test_jobs_ping'), { 'cf-connecting-ip': '198.51.100.4' });
    expect(json(ping).result.structuredContent.data).toEqual({ pong: true });
    const row = env.db
      .select()
      .from(mcpRemoteAudit)
      .all()
      .find((a) => a.event === 'tools/call' && a.tool === 'test_jobs_ping');
    expect(row).toMatchObject({ ok: true, clientName: 'Codex cloud (access token)', ip: '198.51.100.4' });
    expect(row!.batchId).toBeTruthy();
    expect(tokens.list()[0]!.lastUsedIp).toBe('198.51.100.4');

    // A remote tool outside the token's groups: 403 insufficient_scope.
    const outside = await mcp(token, call('get_day_plan', { date: '2026-12-14' }));
    expect(outside.status).toBe(403);
    expect(outside.headers['www-authenticate']).toContain('insufficient_scope');
  });

  it('a group the owner turned off for remote is not usable even if the token has it', async () => {
    await start();
    const { token } = tokens.create({ name: 'All', groups: ['core', 'jobs'] });
    remoteGroups = ['core'];
    const names = (json(await mcp(token, list)).result.tools as Array<{ name: string }>).map((t) => t.name);
    expect(names).toContain('get_day_plan');
    expect(names).not.toContain('test_jobs_ping');
  });

  it('bulk changes from a token wait for approval like any MCP call', async () => {
    await start();
    const { token } = tokens.create({ name: 'Laptop', groups: ['jobs'] });
    const r = await mcp(token, call('test_jobs_bulk', { ids: ['a', 'b'] }));
    expect(json(r).result.structuredContent.data.status).toBe('pending_approval');
    const approvals = expectOk(await env.bus.run('list_mcp_approvals', {}));
    expect(approvals.some((a) => a.command === 'test_jobs_bulk' && a.status === 'pending')).toBe(true);
  });

  it('rejects wrong, revoked and expired tokens with 401', async () => {
    await start();
    const { token, info } = tokens.create({
      name: 'Laptop',
      groups: ['core'],
      expiresAt: '2026-12-20T00:00:00Z',
    });
    expect((await mcp(token, list)).status).toBe(200);
    const wrong = await mcp(`fos_${'x'.repeat(43)}`, list);
    expect(wrong.status).toBe(401);
    expect(wrong.headers['www-authenticate']).toContain('invalid_token');
    expect((await mcp(TOKEN, list)).status).toBe(401); // the local bearer token is never accepted remotely

    now = new Date('2026-12-20T00:00:01Z');
    expect((await mcp(token, list)).status).toBe(401);
    now = new Date('2026-12-14T11:00:00Z');
    expect((await mcp(token, list)).status).toBe(200);
    tokens.revoke(info.id);
    expect((await mcp(token, list)).status).toBe(401);
    expect(
      env.db
        .select()
        .from(mcpRemoteAudit)
        .all()
        .some((a) => a.event === 'mcp_unauthorized'),
    ).toBe(true);
  });

  it('a token is accepted only on /mcp (never on other paths of the remote listener)', async () => {
    await start();
    const { token } = tokens.create({ name: 'Laptop', groups: ['core'] });
    const auth = { host: HOST, authorization: `Bearer ${token}` };
    for (const path of ['/', '/api/run', '/mcp/extra', '/events', '/index.html']) {
      const g = await raw(server.port, { method: 'GET', path, headers: auth });
      expect(g.status, path).toBe(404);
      const p = await raw(server.port, { method: 'POST', path, body: list, headers: auth });
      expect(p.status, path).toBe(404);
    }
    // OAuth endpoints ignore the bearer: the token endpoint still wants an OAuth grant.
    const t = await raw(server.port, {
      method: 'POST',
      path: '/oauth/token',
      body: 'grant_type=client_credentials',
      headers: { ...auth, 'content-type': 'application/x-www-form-urlencoded' },
    });
    expect(t.status).toBeGreaterThanOrEqual(400);
    // Wrong Host is still refused before any auth.
    const host = await raw(server.port, {
      method: 'POST',
      path: '/mcp',
      body: list,
      headers: { ...auth, host: 'evil.example' },
    });
    expect(host.status).toBe(403);
  });

  it('rate limits per token', async () => {
    await start({ mcp: { limit: 2, windowMs: 60_000 } });
    const a = tokens.create({ name: 'A', groups: ['core'] }).token;
    const b = tokens.create({ name: 'B', groups: ['core'] }).token;
    expect((await mcp(a, list)).status).toBe(200);
    expect((await mcp(a, list)).status).toBe(200);
    const limited = await mcp(a, list);
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBeTruthy();
    expect((await mcp(b, list)).status).toBe(200);
  });

  it('the local listener never accepts a fos_ token', async () => {
    const { token } = tokens.create({ name: 'Laptop', groups: ['core'] });
    const local = await startMcpServer({
      port: 0,
      getToken: () => TOKEN,
      commands: [],
      runCommand: approvalRunCommand(env.bus),
    });
    try {
      const r = await raw(local.port, { body: list, headers: { authorization: `Bearer ${token}` } });
      expect(r.status).toBe(401);
    } finally {
      await local.stop();
    }
  });
});

describe('access token commands (Settings → MCP → Access tokens)', () => {
  it('create (owner only, shown once), list without secrets, revoke; never MCP tools', async () => {
    const ctl = createMcpController({ db: env.db, bus: env.bus, portOverride: 0, tunnelBinary: null });
    setMcpController(ctl);
    const denied = await env.bus.run(
      'create_mcp_access_token',
      { name: 'x', groups: ['core'] },
      { actor: 'ai' },
    );
    expect(denied.ok ? null : denied.error.code).toBe('forbidden');
    const viaMcp = await env.bus.run(
      'create_mcp_access_token',
      { name: 'x', groups: ['core'] },
      { actor: 'mcp' },
    );
    expect(viaMcp.ok).toBe(false);

    const created = expectOk(
      await env.bus.run('create_mcp_access_token', {
        name: 'Codex cloud',
        groups: ['core', 'jobs'],
        expiresAt: '2027-12-14T00:00:00Z',
        clientNote: 'env job-search',
      }),
    );
    expect(created.token).toMatch(/^fos_/);
    const listed = expectOk(await env.bus.run('list_mcp_access_tokens', {}));
    expect(listed).toHaveLength(1);
    expect(JSON.stringify(listed)).not.toContain(created.token.slice(8));
    expect(listed[0]).toMatchObject({ name: 'Codex cloud', groups: ['core', 'jobs'], status: 'active' });

    const bad = await env.bus.run('create_mcp_access_token', { name: 'x', groups: [] });
    expect(bad.ok).toBe(false);

    expect(ctl.accessTokens.verify(created.token, null)).not.toBeNull();
    expectOk(await env.bus.run('revoke_mcp_access_token', { id: created.info.id }));
    expect(ctl.accessTokens.verify(created.token, null)).toBeNull();
    const missing = await env.bus.run('revoke_mcp_access_token', { id: 'nope' });
    expect(missing.ok ? null : missing.error.code).toBe('not_found');

    for (const n of ['create_mcp_access_token', 'list_mcp_access_tokens', 'revoke_mcp_access_token'])
      expect(NEVER_MCP.has(n)).toBe(true);
    await ctl.stop();
  });

  it('get_server_info is a read-only tool in every group (local connection fills local groups)', async () => {
    const ctl = createMcpController({
      db: env.db,
      bus: env.bus,
      portOverride: 0,
      tunnelBinary: null,
      version: '1.2.3',
    });
    setMcpController(ctl);
    expectOk(await env.bus.run('set_preference', { key: 'mcp', value: { enabled: true, port: 7457 } }));
    await ctl.sync();
    const st = ctl.status();
    const token = env.platform.secrets.get('mcp.token')!;
    const r = await raw(st.port!, {
      body: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'get_server_info', arguments: {} },
      },
      headers: { authorization: `Bearer ${token}` },
    });
    expect(r.status).toBe(200);
    const data = JSON.parse(r.body).result.structuredContent.data;
    expect(data).toMatchObject({
      server: 'founder-os',
      app_version: '1.2.3',
      connection: 'local',
      tool_groups: ['core', 'jobs'],
      // no named-tunnel hostname by default (os.example.com is only a placeholder)
      hostname: null,
      mcp_url: null,
    });
    await ctl.stop();
  });
});
