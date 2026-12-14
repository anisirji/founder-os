import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { startMcpServer, type McpServerHandle } from '@core/mcp/server.js';
import { writeTokenFile } from '@core/mcp/token.js';
import { commands, fakeRunCommand, TOKEN } from './helpers.js';

vi.setConfig({ testTimeout: 20_000, hookTimeout: 20_000 });

// In the app the bundle is built by scripts/build-mcp-shim.mjs (pnpm build → out/mcp). Tests build their own copy.
const APP = fileURLToPath(new URL('../../../', import.meta.url));
const SHIM = join(APP, '.tmp', 'mcp-test', 'founder-os-mcp.cjs');

let server: McpServerHandle;
const fake = fakeRunCommand();
let dir: string;

beforeAll(async () => {
  execFileSync(process.execPath, [join(APP, 'scripts', 'build-mcp-shim.mjs'), SHIM], { stdio: 'ignore' });
  if (!existsSync(SHIM)) throw new Error('Shim bundle was not built.');
  dir = await mkdtemp(join(tmpdir(), 'founder-os-mcp-'));
  server = await startMcpServer({ port: 0, getToken: () => TOKEN, commands, runCommand: fake.run });
});
afterAll(async () => {
  await server.stop();
  await rm(dir, { recursive: true, force: true });
});

function shimClient(env: Record<string, string>) {
  const transport = new StdioClientTransport({
    // SHIM_RUNTIME=/path/to/Electron runs the bundle the way the packaged app will (ELECTRON_RUN_AS_NODE=1).
    command: process.env.SHIM_RUNTIME ?? process.execPath,
    args: [SHIM],
    env: {
      PATH: process.env.PATH ?? '',
      ...(process.env.SHIM_RUNTIME ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
      ...env,
    },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'shim-test', version: '0' });
  return { client, transport };
}

describe('stdio shim (bundled dist/founder-os-mcp.cjs)', () => {
  it('lists tools and calls one end-to-end with an inline token', async () => {
    const { client, transport } = shimClient({ ANI_OS_MCP_URL: server.url, ANI_OS_MCP_TOKEN: TOKEN });
    await client.connect(transport);
    expect(client.getServerVersion()?.name).toBe('founder-os');

    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['create_task', 'explode', 'get_day_plan', 'weird']);

    fake.calls.length = 0;
    const r = await client.callTool({ name: 'create_task', arguments: { title: 'Via shim' } });
    expect(r.isError).toBeFalsy();
    expect((r.structuredContent as { data: { title: string } }).data.title).toBe('Via shim');
    expect(fake.calls[0]?.ctx.actor).toBe('mcp');

    const e = await client.callTool({ name: 'create_task', arguments: { title: 'dup' } });
    expect(e.isError).toBe(true);
    expect(e.structuredContent).toEqual({ error: { code: 'CONFLICT', message: 'Task already exists' } });
    await client.close();
  });

  it('also accepts the FOUNDER_OS_MCP_* spelling of the env vars', async () => {
    const { client, transport } = shimClient({ FOUNDER_OS_MCP_URL: server.url, FOUNDER_OS_MCP_TOKEN: TOKEN });
    await client.connect(transport);
    expect(client.getServerVersion()?.name).toBe('founder-os');
    expect((await client.listTools()).tools.length).toBe(4);
    await client.close();
  });

  it('reads the token from a token file', async () => {
    const tokenFile = join(dir, 'mcp-token');
    await writeTokenFile(tokenFile, TOKEN);
    const { client, transport } = shimClient({
      ANI_OS_MCP_URL: server.url,
      ANI_OS_MCP_TOKEN_FILE: tokenFile,
    });
    await client.connect(transport);
    const r = await client.callTool({ name: 'get_day_plan', arguments: { date: '2026-12-14' } });
    expect(r.isError).toBeFalsy();
    await client.close();
  });

  it('reports a rejected token as a readable error instead of hanging', async () => {
    const { client, transport } = shimClient({ ANI_OS_MCP_URL: server.url, ANI_OS_MCP_TOKEN: 'wrong' });
    await expect(client.connect(transport)).rejects.toThrow(/rejected the MCP token/);
    await client.close().catch(() => {});
  });

  it('reports a server that is not running', async () => {
    const off = await startMcpServer({ port: 0, getToken: () => TOKEN, commands, runCommand: fake.run });
    const url = off.url;
    await off.stop();
    const { client, transport } = shimClient({ ANI_OS_MCP_URL: url, ANI_OS_MCP_TOKEN: TOKEN });
    await expect(client.connect(transport)).rejects.toThrow(/not reachable/);
    await client.close().catch(() => {});
  });

  it('refuses a non-loopback URL so the token never leaves the machine', async () => {
    const { client, transport } = shimClient({
      ANI_OS_MCP_URL: 'http://example.com/mcp',
      ANI_OS_MCP_TOKEN: TOKEN,
    });
    let stderr = '';
    transport.stderr?.on('data', (c: Buffer) => (stderr += c.toString()));
    await expect(client.connect(transport)).rejects.toThrow();
    expect(stderr).toContain('loopback');
    await client.close().catch(() => {});
  });
});
