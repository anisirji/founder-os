import { createHash, randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { defineCommand, type AnyCommand } from '@core/bus/types';
import { approvalRunCommand } from '@core/mcp/approvals';
import { groupMembers, toolsForGroups, type McpGroup } from '@core/mcp/groups';
import { OAuthService, scopesToGroups } from '@core/mcp/remote/oauth';
import { startRemoteMcpServer, type RemoteServerHandle } from '@core/mcp/remote/server';
import { mcpRemoteAudit, mcpOauthTokens } from '@core/db/tables/mcpRemote';
import { createTestEnv, type TestEnv } from '../../helpers/db';
import { raw, initializeBody, TOKEN, type RawResponse } from './helpers';

vi.setConfig({ testTimeout: 20_000 });

const BASE = 'https://fake-abc-tunnel.trycloudflare.com';
const HOST = 'fake-abc-tunnel.trycloudflare.com';
const RESOURCE = `${BASE}/mcp`;
const CHATGPT_REDIRECT = 'https://chatgpt.com/connector_platform_oauth_redirect';

/** test-only commands: one per group */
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
const extPing = {
  ...defineCommand({
    name: 'test_ext_ping',
    description: 'extended group test tool',
    input: z.object({}),
    output: z.object({ pong: z.literal(true) }),
    mutates: false,
    exposeToAi: false,
    run: () => ({ pong: true as const }),
  }),
  mcpGroup: 'extended',
} as AnyCommand;

let env: TestEnv;
let oauth: OAuthService;
let server: RemoteServerHandle;
let remoteGroups: McpGroup[];
let now: Date;
let metaDocs: Record<string, unknown>;
let consentSeen: number;

async function start(rateRules?: Record<string, { limit: number; windowMs: number }>) {
  env = createTestEnv({ extraCommands: [jobsPing, extPing] });
  remoteGroups = ['core', 'jobs'];
  now = new Date('2026-12-14T10:00:00Z');
  metaDocs = {};
  consentSeen = 0;
  oauth = new OAuthService({
    db: env.db,
    getKey: () => Buffer.alloc(32, 7),
    allowedScopes: () => remoteGroups.map((g) => `tools:${g}`),
    now: () => now,
    fetchClientMetadata: async (url) => {
      if (!(url in metaDocs)) throw new Error('404');
      return metaDocs[url];
    },
    onConsentRequest: () => void consentSeen++,
  });
  const commands = env.bus
    .list()
    .map((c) => env.bus.get(c.name)!)
    .map((c) => c as AnyCommand & { mcpGroup?: unknown });
  const members = groupMembers(commands);
  const exposed = new Set(Object.values(members).flat());
  server = await startRemoteMcpServer({
    port: 0,
    publicUrl: () => BASE,
    oauth,
    commands: commands.map((c) => ({ ...c, exposeToMcp: exposed.has(c.name) })),
    runCommand: approvalRunCommand(env.bus),
    toolsForScopes: (scopes) =>
      toolsForGroups(
        members,
        scopesToGroups(scopes).filter((g) => remoteGroups.includes(g)),
      ),
    ...(rateRules ? { rateRules } : {}),
  });
}

beforeEach(async () => start());
afterEach(async () => {
  await server.stop();
  env.close();
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed JSON bodies in assertions
const json = (r: RawResponse) => JSON.parse(r.body) as Record<string, any>;
const get = (path: string, headers: Record<string, string> = {}) =>
  raw(server.port, { method: 'GET', path, headers: { host: HOST, ...headers } });
const postJson = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  raw(server.port, { method: 'POST', path, body, headers: { host: HOST, ...headers } });
const postForm = (path: string, form: Record<string, string>, headers: Record<string, string> = {}) =>
  raw(server.port, {
    method: 'POST',
    path,
    body: new URLSearchParams(form).toString(),
    headers: { host: HOST, 'content-type': 'application/x-www-form-urlencoded', ...headers },
  });
const mcp = (
  token: string | null,
  body: unknown = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
) => postJson('/mcp', body, token ? { authorization: `Bearer ${token}` } : {});

function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

async function register(redirect = CHATGPT_REDIRECT, extra: Record<string, unknown> = {}) {
  const r = await postJson('/oauth/register', {
    client_name: 'ChatGPT',
    redirect_uris: [redirect],
    ...extra,
  });
  expect(r.status).toBe(201);
  return json(r) as { client_id: string; client_secret?: string };
}

function authorizeUrl(p: Record<string, string>) {
  return `/oauth/authorize?${new URLSearchParams({ response_type: 'code', code_challenge_method: 'S256', resource: RESOURCE, state: 'st8', ...p })}`;
}

/** Full happy path up to the code. */
async function getCode(
  clientId: string,
  opts: { redirect?: string; scope?: string; approveScopes?: string[] } = {},
) {
  const { verifier, challenge } = pkce();
  const redirect = opts.redirect ?? CHATGPT_REDIRECT;
  const page = await get(
    authorizeUrl({
      client_id: clientId,
      redirect_uri: redirect,
      code_challenge: challenge,
      ...(opts.scope ? { scope: opts.scope } : {}),
    }),
  );
  expect(page.status).toBe(200);
  expect(page.body).toContain('Approve this connection on your Mac');
  const [req] = oauth.listRequests();
  expect(page.body).toContain(req!.displayCode);
  const waitPath = /url=([^"]+)"/.exec(page.body)![1]!.replace(/&amp;/g, '&').replace(BASE, '');
  // still waiting
  expect((await get(waitPath)).status).toBe(200);
  oauth.decide(req!.id, true, opts.approveScopes);
  const done = await get(waitPath);
  expect(done.status).toBe(302);
  const loc = new URL(done.headers.location as string);
  expect(loc.searchParams.get('state')).toBe('st8');
  expect(loc.searchParams.get('iss')).toBe(BASE);
  return { code: loc.searchParams.get('code')!, verifier, redirect, location: loc };
}

async function tokens(clientId: string, opts: Parameters<typeof getCode>[1] = {}) {
  const { code, verifier, redirect } = await getCode(clientId, opts);
  const r = await postForm('/oauth/token', {
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    redirect_uri: redirect,
    client_id: clientId,
    resource: RESOURCE,
  });
  expect(r.status).toBe(200);
  return json(r) as { access_token: string; refresh_token: string; scope: string; expires_in: number };
}

describe('remote MCP discovery', () => {
  it('serves RFC 9728 + RFC 8414 metadata for ChatGPT / Claude', async () => {
    const prm = json(await get('/.well-known/oauth-protected-resource/mcp'));
    expect(prm).toMatchObject({
      resource: RESOURCE,
      authorization_servers: [BASE],
      bearer_methods_supported: ['header'],
    });
    expect(prm.scopes_supported).toEqual(['tools:core', 'tools:jobs']);
    expect(json(await get('/.well-known/oauth-protected-resource')).resource).toBe(RESOURCE);
    for (const p of ['/.well-known/oauth-authorization-server', '/.well-known/openid-configuration']) {
      const as = json(await get(p));
      expect(as).toMatchObject({
        issuer: BASE,
        authorization_endpoint: `${BASE}/oauth/authorize`,
        token_endpoint: `${BASE}/oauth/token`,
        registration_endpoint: `${BASE}/oauth/register`,
        code_challenge_methods_supported: ['S256'],
        client_id_metadata_document_supported: true,
        authorization_response_iss_parameter_supported: true,
      });
      expect(as.token_endpoint_auth_methods_supported).toContain('none');
    }
  });

  it('answers /mcp without a token with 401 + resource_metadata (the OAuth trigger)', async () => {
    const r = await mcp(null);
    expect(r.status).toBe(401);
    expect(r.headers['www-authenticate']).toContain(
      `resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp"`,
    );
    expect(r.headers['www-authenticate']).toContain('scope="tools:core tools:jobs"');
  });

  it('never accepts the local bearer token, and rejects other hosts / non-MCP paths', async () => {
    const r = await mcp(TOKEN);
    expect(r.status).toBe(401);
    expect(r.headers['www-authenticate']).toContain('error="invalid_token"');
    expect(
      (
        await raw(server.port, {
          method: 'POST',
          path: '/mcp',
          body: initializeBody,
          headers: { host: '127.0.0.1' },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await raw(server.port, {
          method: 'GET',
          path: '/.well-known/oauth-protected-resource',
          headers: { host: 'evil.example' },
        })
      ).status,
    ).toBe(403);
    expect((await get('/settings')).status).toBe(404);
  });
});

describe('OAuth 2.1 flows', () => {
  it('DCR → consent in app → code (PKCE S256) → token → MCP tools limited to scope', async () => {
    const client = await register();
    expect(client.client_id).toMatch(/^mcp_/);
    expect(client.client_secret).toBeUndefined();
    const t = await tokens(client.client_id);
    expect(consentSeen).toBe(1);
    expect(t.scope).toBe('tools:core tools:jobs');
    expect(t.expires_in).toBe(3600);

    const list = json(await mcp(t.access_token));
    const names = (list.result.tools as Array<{ name: string }>).map((x) => x.name);
    expect(names).toContain('test_jobs_ping');
    expect(names).toContain('get_day_plan');
    expect(names).not.toContain('test_ext_ping');

    const call = json(
      await mcp(t.access_token, {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'test_jobs_ping', arguments: {} },
      }),
    );
    expect(call.result.structuredContent.data).toEqual({ pong: true });

    // Audit: the tool call is logged with the client and its change_log batch.
    const audit = env.db.select().from(mcpRemoteAudit).all();
    const row = audit.find((a) => a.event === 'tools/call' && a.tool === 'test_jobs_ping');
    expect(row).toMatchObject({ ok: true, clientName: 'ChatGPT' });
    expect(row!.batchId).toBeTruthy();

    // Tokens are stored hashed only.
    const stored = env.db.select().from(mcpOauthTokens).all();
    expect(stored).toHaveLength(2);
    expect(JSON.stringify(stored)).not.toContain(t.access_token);
    expect(JSON.stringify(stored)).not.toContain(t.refresh_token);
    expect(oauth.listClients()).toMatchObject([{ id: client.client_id, name: 'ChatGPT', activeTokens: 2 }]);
  });

  it('owner can narrow scopes at consent; an out-of-scope tool call gets 403 insufficient_scope', async () => {
    const client = await register();
    const t = await tokens(client.client_id, { approveScopes: ['tools:core'] });
    expect(t.scope).toBe('tools:core');
    const names = (json(await mcp(t.access_token)).result.tools as Array<{ name: string }>).map(
      (x) => x.name,
    );
    expect(names).not.toContain('test_jobs_ping');
    const r = await mcp(t.access_token, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'test_jobs_ping', arguments: {} },
    });
    expect(r.status).toBe(403);
    expect(r.headers['www-authenticate']).toContain('error="insufficient_scope"');
  });

  it('wrong scope: asking for a group not enabled for remote fails; disabling a group hides it from live tokens', async () => {
    const client = await register();
    const { challenge } = pkce();
    const r = await get(
      authorizeUrl({
        client_id: client.client_id,
        redirect_uri: CHATGPT_REDIRECT,
        code_challenge: challenge,
        scope: 'tools:extended',
      }),
    );
    expect(r.status).toBe(302);
    expect(new URL(r.headers.location as string).searchParams.get('error')).toBe('invalid_scope');
    // Unknown scopes (openid, offline_access) are ignored → defaults to the remote groups.
    const t = await tokens(client.client_id, { scope: 'openid offline_access tools:jobs' });
    expect(t.scope).toBe('tools:jobs');
    remoteGroups = ['core'];
    expect(json(await mcp(t.access_token)).result.tools).toEqual([]);
  });

  it('refresh rotates; reusing an old refresh token revokes the whole family', async () => {
    const client = await register();
    const t1 = await tokens(client.client_id);
    const r = await postForm('/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: t1.refresh_token,
      client_id: client.client_id,
    });
    expect(r.status).toBe(200);
    const t2 = json(r);
    expect(t2.refresh_token).not.toBe(t1.refresh_token);
    expect((await mcp(t2.access_token)).status).toBe(200);

    // cannot widen on refresh
    const wide = await postForm('/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: t2.refresh_token,
      client_id: client.client_id,
      scope: 'tools:core tools:extended',
    });
    expect(json(wide).error).toBe('invalid_scope');

    const replay = await postForm('/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: t1.refresh_token,
      client_id: client.client_id,
    });
    expect(replay.status).toBe(400);
    expect(json(replay).error).toBe('invalid_grant');
    expect((await mcp(t2.access_token)).status).toBe(401);
    const after = await postForm('/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: t2.refresh_token,
      client_id: client.client_id,
    });
    expect(json(after).error).toBe('invalid_grant');
  });

  it('access tokens expire; expired refresh tokens give invalid_grant', async () => {
    const client = await register();
    const t = await tokens(client.client_id);
    now = new Date(now.getTime() + 3601_000);
    expect((await mcp(t.access_token)).status).toBe(401);
    now = new Date(now.getTime() + 31 * 24 * 3600_000);
    const r = await postForm('/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: t.refresh_token,
      client_id: client.client_id,
    });
    expect(json(r).error).toBe('invalid_grant');
  });

  it('PKCE: wrong verifier, missing S256, reused code', async () => {
    const client = await register();
    const { code, redirect } = await getCode(client.client_id);
    const bad = await postForm('/oauth/token', {
      grant_type: 'authorization_code',
      code,
      code_verifier: 'x'.repeat(43),
      redirect_uri: redirect,
      client_id: client.client_id,
    });
    expect(json(bad).error).toBe('invalid_grant');

    const plain = await get(
      authorizeUrl({
        client_id: client.client_id,
        redirect_uri: CHATGPT_REDIRECT,
        code_challenge: 'abc',
        code_challenge_method: 'plain',
      }),
    );
    expect(new URL(plain.headers.location as string).searchParams.get('error')).toBe('invalid_request');

    const ok = await getCode(client.client_id);
    const form = {
      grant_type: 'authorization_code',
      code: ok.code,
      code_verifier: ok.verifier,
      redirect_uri: ok.redirect,
      client_id: client.client_id,
    };
    const first = json(await postForm('/oauth/token', form));
    expect(first.access_token).toBeTruthy();
    const second = await postForm('/oauth/token', form);
    expect(json(second).error).toBe('invalid_grant');
    expect((await mcp(first.access_token)).status).toBe(401); // replayed code revokes what it issued
  });

  it('bad redirect: unregistered redirect_uri gets an error page (no redirect); bad registrations are refused', async () => {
    const client = await register();
    const { challenge } = pkce();
    const r = await get(
      authorizeUrl({
        client_id: client.client_id,
        redirect_uri: 'https://evil.example/cb',
        code_challenge: challenge,
      }),
    );
    expect(r.status).toBe(400);
    expect(r.headers.location).toBeUndefined();
    expect(r.body).toContain('redirect address is not registered');
    expect(oauth.listRequests()).toHaveLength(0);

    for (const uri of ['http://evil.example/cb', 'javascript:alert(1)', 'https://x.example/cb#frag']) {
      const reg = await postJson('/oauth/register', { redirect_uris: [uri] });
      expect(reg.status).toBe(400);
      expect(json(reg).error).toBe('invalid_redirect_uri');
    }
    const unknown = await get(
      authorizeUrl({ client_id: 'nope', redirect_uri: CHATGPT_REDIRECT, code_challenge: challenge }),
    );
    expect(unknown.status).toBe(400);
  });

  it('loopback redirects match on any port (Claude Code / Codex native clients)', async () => {
    const client = await register('http://localhost/callback');
    const { code, verifier } = await getCode(client.client_id, {
      redirect: 'http://localhost:53122/callback',
    });
    const r = await postForm('/oauth/token', {
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      redirect_uri: 'http://localhost:53122/callback',
      client_id: client.client_id,
    });
    expect(r.status).toBe(200);
  });

  it('owner deny redirects with access_denied', async () => {
    const client = await register();
    const { challenge } = pkce();
    const page = await get(
      authorizeUrl({
        client_id: client.client_id,
        redirect_uri: CHATGPT_REDIRECT,
        code_challenge: challenge,
      }),
    );
    const waitPath = /url=([^"]+)"/.exec(page.body)![1]!.replace(/&amp;/g, '&').replace(BASE, '');
    oauth.decide(oauth.listRequests()[0]!.id, false);
    const done = await get(waitPath);
    expect(new URL(done.headers.location as string).searchParams.get('error')).toBe('access_denied');
    expect(oauth.listClients()).toHaveLength(0);
  });

  it('revocation (RFC 7009) and revoking a client in Settings', async () => {
    const client = await register();
    const t = await tokens(client.client_id);
    const r = await postForm('/oauth/revoke', { token: t.access_token, client_id: client.client_id });
    expect(r.status).toBe(200);
    expect((await mcp(t.access_token)).status).toBe(401);
    // refresh still works until the client is revoked
    const t2 = json(
      await postForm('/oauth/token', {
        grant_type: 'refresh_token',
        refresh_token: t.refresh_token,
        client_id: client.client_id,
      }),
    );
    expect((await mcp(t2.access_token)).status).toBe(200);
    expect(oauth.revokeClient(client.client_id)).toBe(true);
    expect((await mcp(t2.access_token)).status).toBe(401);
    const again = await postForm('/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: t2.refresh_token,
      client_id: client.client_id,
    });
    expect(again.status).toBe(401);
    expect(oauth.listClients()).toHaveLength(0);
  });

  it('confidential DCR clients authenticate with client_secret (basic or post)', async () => {
    const client = await register(CHATGPT_REDIRECT, { token_endpoint_auth_method: 'client_secret_basic' });
    expect(client.client_secret).toBeTruthy();
    const { code, verifier, redirect } = await getCode(client.client_id);
    const form = { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect };
    const noAuth = await postForm('/oauth/token', { ...form, client_id: client.client_id });
    expect(noAuth.status).toBe(401);
    const basic = Buffer.from(`${client.client_id}:${client.client_secret}`).toString('base64');
    const r = await postForm('/oauth/token', form, { authorization: `Basic ${basic}` });
    expect(r.status).toBe(200);
  });

  it('Client ID Metadata Documents (CIMD): ChatGPT-style URL client ids', async () => {
    const cid = 'https://chatgpt.com/oauth/client.json';
    metaDocs[cid] = {
      client_id: cid,
      client_name: 'ChatGPT',
      redirect_uris: [CHATGPT_REDIRECT],
      token_endpoint_auth_method: 'none',
    };
    const t = await tokens(cid);
    expect((await mcp(t.access_token)).status).toBe(200);
    expect(oauth.listClients()[0]).toMatchObject({ id: cid, kind: 'cimd' });
    // A document whose client_id does not match its URL is rejected.
    const bad = 'https://bad.example/client.json';
    metaDocs[bad] = { client_id: 'https://other.example/x', redirect_uris: [CHATGPT_REDIRECT] };
    const { challenge } = pkce();
    expect(
      (await get(authorizeUrl({ client_id: bad, redirect_uri: CHATGPT_REDIRECT, code_challenge: challenge })))
        .status,
    ).toBe(400);
  });

  it('a token is bound to the resource it was issued for (RFC 8707)', async () => {
    const client = await register();
    const { challenge } = pkce();
    const r = await get(
      authorizeUrl({
        client_id: client.client_id,
        redirect_uri: CHATGPT_REDIRECT,
        code_challenge: challenge,
        resource: 'https://other.example/mcp',
      }),
    );
    expect(new URL(r.headers.location as string).searchParams.get('error')).toBe('invalid_target');
    const t = await tokens(client.client_id);
    expect(oauth.verifyAccess(t.access_token, 'https://new-url.trycloudflare.com/mcp')).toBeNull();
  });
});

describe('consent request bounds', () => {
  it('keeps at most 10 sign-in requests waiting (oldest dropped)', async () => {
    const client = await register();
    for (let i = 0; i < 12; i++)
      await oauth.authorize(
        new URLSearchParams({
          response_type: 'code',
          client_id: client.client_id,
          redirect_uri: CHATGPT_REDIRECT,
          code_challenge: pkce().challenge,
          code_challenge_method: 'S256',
        }),
        BASE,
      );
    expect(oauth.listRequests()).toHaveLength(10);
    now = new Date(now.getTime() + 601_000);
    expect(oauth.listRequests()).toHaveLength(0); // expired after 10 minutes
  });
});

describe('remote rate limiting', () => {
  it('limits registration per IP and answers 429 with Retry-After', async () => {
    await server.stop();
    env.close();
    await start({ ip: { limit: 1000, windowMs: 60_000 }, register: { limit: 2, windowMs: 60_000 } });
    await register();
    await register();
    const r = await postJson(
      '/oauth/register',
      { redirect_uris: [CHATGPT_REDIRECT] },
      { 'cf-connecting-ip': '203.0.113.9' },
    );
    expect(r.status).toBe(201); // other client IP has its own bucket
    const limited = await postJson('/oauth/register', { redirect_uris: [CHATGPT_REDIRECT] });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect(
      env.db
        .select()
        .from(mcpRemoteAudit)
        .all()
        .some((a) => a.event === 'rate_limited'),
    ).toBe(true);
  });
});
