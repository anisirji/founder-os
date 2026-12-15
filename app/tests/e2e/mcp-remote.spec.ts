import { chmodSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchApp, type Launched } from './launch';

/**
 * Settings → MCP: tool groups, remote access with a FAKE cloudflared (nothing is exposed publicly), the consent
 * flow from the browser side, and the setup guide Copy buttons.
 */
let l: Launched | undefined;
test.afterEach(async () => {
  await l?.close();
  l = undefined;
});

/** HTTP to the remote listener with the tunnel Host header (what cloudflared forwards). */
function call(host: string, method: string, path: string, body?: unknown) {
  return new Promise<{ status: number; body: string }>((res, rej) => {
    const r = request(
      { host: '127.0.0.1', port: 17458, method, path, headers: { host, 'content-type': 'application/json' } },
      (resp) => {
        let b = '';
        resp.on('data', (c: Buffer) => (b += c.toString()));
        resp.on('end', () => res({ status: resp.statusCode ?? 0, body: b }));
      },
    );
    r.on('error', rej);
    if (body !== undefined) r.write(JSON.stringify(body));
    r.end();
  });
}

const FAKE = resolve(__dirname, '../unit/mcp/fixtures/fake-cloudflared.mjs');

test('tool groups, remote access via a fake tunnel, consent, setup guide copy', async () => {
  l = await launchApp();
  const { page, app, dataDir } = l;
  await page.getByTestId('nav-settings').click();
  await page.getByTestId('settings-tab-remote').click();

  // Groups: jobs on for local by default; switching it off applies at once.
  await expect(page.getByTestId('mcp-group-jobs-local')).toHaveAttribute('data-state', 'on');
  await page.getByTestId('mcp-group-jobs-local').getByRole('switch').click();
  await expect(page.getByTestId('mcp-group-jobs-local')).toHaveAttribute('data-state', 'off');
  const groups = await page.evaluate(() => window.ani.run('get_mcp_status', {}));
  expect(
    groups.ok &&
      (groups.data as { groups: Array<{ id: string; local: boolean }> }).groups.find((g) => g.id === 'jobs')!
        .local,
  ).toBe(false);

  // Remote access off by default.
  await expect(page.getByTestId('settings-mcp-remote-toggle')).toHaveAttribute('data-state', 'off');
  await expect(page.getByTestId('mcp-remote-state')).toHaveText('stopped');

  // Point the app at a fake cloudflared (a wrapper running the test fixture with this Node), then switch on.
  const wrapper = join(dataDir, 'fake-cloudflared');
  writeFileSync(wrapper, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  chmodSync(wrapper, 0o755);
  await page.evaluate(
    (p) =>
      window.ani.run('set_preference', {
        key: 'mcp.remote',
        value: { enabled: false, mode: 'quick', hostname: null, port: 17458, cloudflaredPath: p },
      }),
    wrapper,
  );
  await page.getByTestId('settings-mcp-remote-toggle').click();
  await expect(page.getByTestId('mcp-remote-state')).toHaveText('online', { timeout: 15_000 });
  await expect(page.getByTestId('mcp-remote-url')).toHaveText(
    /^https:\/\/fake-[a-z0-9]+-tunnel\.trycloudflare\.com\/mcp$/,
  );
  const mcpUrl = (await page.getByTestId('mcp-remote-url').textContent())!;
  const host = new URL(mcpUrl).host;

  // Browser side of a sign-in against the remote listener (Host = tunnel hostname), approved in Settings.
  const regRes = await call(host, 'POST', '/oauth/register', {
    client_name: 'E2E Client',
    redirect_uris: ['https://client.example/cb'],
  });
  const clientId = (JSON.parse(regRes.body) as { client_id: string }).client_id;
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: 'https://client.example/cb',
    code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    code_challenge_method: 'S256',
    state: 's',
  });
  const authPage = await call(host, 'GET', `/oauth/authorize?${q}`);
  const reg = { status: authPage.status, html: authPage.body };
  expect(reg.status).toBe(200);
  const code = /class="code">([A-Z0-9-]+)</.exec(reg.html)![1]!;
  await expect(page.getByTestId('mcp-oauth-request-code')).toHaveText(code);
  await page.getByTestId('mcp-oauth-approve').click();
  await expect(page.getByTestId('mcp-oauth-request')).toHaveCount(0);

  // Remote off again: tunnel stopped.
  await page.getByTestId('settings-mcp-remote-toggle').click();
  await expect(page.getByTestId('mcp-remote-state')).toHaveText('stopped');

  // Setup guide: Codex skill copy (the owner's clipboard is restored afterwards).
  const saved = await app.evaluate(({ clipboard }) => clipboard.readText());
  await page.getByTestId('mcp-setup-tab-codex').click();
  await page.getByTestId('mcp-setup-copy-codex.skill').click();
  const clip = await app.evaluate(({ clipboard }) => clipboard.readText());
  expect(clip).toContain('name: founder-os-job-search');
  expect(clip).toContain('Before each external action');
  await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), saved);
});

/** JSON-RPC to the remote listener's /mcp with a bearer (what Codex with bearer_token_env_var sends). */
function mcpPost(port: number, host: string, token: string, body: unknown) {
  return new Promise<{ status: number; body: string }>((res, rej) => {
    const r = request(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: '/mcp',
        headers: {
          host,
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'cf-connecting-ip': '198.51.100.9',
        },
      },
      (resp) => {
        let b = '';
        resp.on('data', (c: Buffer) => (b += c.toString()));
        resp.on('end', () => res({ status: resp.statusCode ?? 0, body: b }));
      },
    );
    r.on('error', rej);
    r.write(JSON.stringify(body));
    r.end();
  });
}

test('access tokens: create (shown once), use on the remote /mcp, get_server_info, revoke', async () => {
  l = await launchApp();
  const { page, dataDir } = l;
  await page.getByTestId('nav-settings').click();
  await page.getByTestId('settings-tab-remote').click();

  // No named-tunnel hostname by default: the token help asks for one instead of showing a URL.
  await expect(page.getByTestId('mcp-tokens-url')).toHaveText('your remote MCP URL');

  // Create a token in Settings → MCP → Access tokens.
  await page.getByTestId('mcp-token-name').fill('E2E laptop');
  await page.getByTestId('mcp-token-note').fill('Codex CLI');
  await page.getByTestId('mcp-token-create').click();
  await expect(page.getByTestId('mcp-token-value')).toHaveText(/^fos_[A-Za-z0-9_-]{43}$/);
  const token = (await page.getByTestId('mcp-token-value').textContent())!;
  await page.getByTestId('mcp-token-done').click();
  await expect(page.getByTestId('mcp-token-created')).toHaveCount(0);
  const row = page.getByTestId('mcp-token-row');
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAttribute('data-status', 'active');
  await expect(row).toContainText(token.slice(0, 8));
  await expect(row).not.toContainText(token.slice(8));

  // Remote access through the fake tunnel.
  const wrapper = join(dataDir, 'fake-cloudflared');
  writeFileSync(wrapper, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  chmodSync(wrapper, 0o755);
  await page.evaluate(
    (p) =>
      window.ani.run('set_preference', {
        key: 'mcp.remote',
        value: { enabled: true, mode: 'quick', hostname: 'os.example.com', port: 17459, cloudflaredPath: p },
      }),
    wrapper,
  );
  await expect(page.getByTestId('mcp-remote-state')).toHaveText('online', { timeout: 15_000 });
  const host = new URL((await page.getByTestId('mcp-remote-url').textContent())!).host;

  const info = await mcpPost(17459, host, token, {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'get_server_info', arguments: {} },
  });
  expect(info.status).toBe(200);
  const data = (
    JSON.parse(info.body) as {
      result: { structuredContent: { data: Record<string, unknown> } };
    }
  ).result.structuredContent.data;
  expect(data).toMatchObject({
    server: 'founder-os',
    connection: 'remote',
    client: 'E2E laptop (access token)',
    tool_groups: ['core', 'jobs'],
    remote_online: true,
  });
  expect(typeof data.app_version).toBe('string');
  await expect(row).toContainText('198.51.100.9');

  // Revoke in Settings: the next call is rejected.
  await row.getByTestId('mcp-token-revoke').click();
  await expect(row).toHaveAttribute('data-status', 'revoked');
  const after = await mcpPost(17459, host, token, {
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/list',
    params: {},
  });
  expect(after.status).toBe(401);

  await page.evaluate(() =>
    window.ani.run('set_preference', {
      key: 'mcp.remote',
      value: {
        enabled: false,
        mode: 'quick',
        hostname: 'os.example.com',
        port: 17459,
        cloudflaredPath: null,
      },
    }),
  );
});
