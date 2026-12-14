import { describe, expect, it } from 'vitest';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  isAllowedHost,
  isAllowedOrigin,
  isLoopbackAddress,
  parseBearer,
  tokensEqual,
} from '@core/mcp/security.js';
import { generateToken, readTokenFile, writeTokenFile } from '@core/mcp/token.js';
import { clientConfig, DEFAULT_SHIM_COMMAND, DEFAULT_SHIM_PATH } from '@core/mcp/clientConfig.js';

describe('security helpers', () => {
  it('recognises loopback remote addresses only', () => {
    for (const a of ['127.0.0.1', '127.1.2.3', '::1', '::ffff:127.0.0.1'])
      expect(isLoopbackAddress(a), a).toBe(true);
    for (const a of ['10.0.0.5', '192.168.1.2', '::ffff:10.0.0.1', 'fe80::1', '', undefined]) {
      expect(isLoopbackAddress(a), String(a)).toBe(false);
    }
  });

  it('allows a missing or loopback Origin only', () => {
    expect(isAllowedOrigin(undefined)).toBe(true);
    for (const o of [
      'http://localhost',
      'http://localhost:5173',
      'https://127.0.0.1:7457',
      'http://[::1]:1',
    ]) {
      expect(isAllowedOrigin(o), o).toBe(true);
    }
    for (const o of [
      'null',
      '',
      'http://evil.example',
      'http://localhost.evil.example',
      'http://a.localhost',
      'chrome-extension://abc',
      'file:///x',
    ]) {
      expect(isAllowedOrigin(o), o).toBe(false);
    }
  });

  it('allows loopback Host headers only', () => {
    for (const h of [undefined, '127.0.0.1:7457', 'localhost:7457', '[::1]:7457', 'localhost'])
      expect(isAllowedHost(h)).toBe(true);
    for (const h of ['evil.example:7457', '0.0.0.0:7457', '192.168.0.1'])
      expect(isAllowedHost(h)).toBe(false);
  });

  it('parses bearer headers and compares tokens exactly', () => {
    expect(parseBearer('Bearer abc')).toBe('abc');
    expect(parseBearer('bearer   abc ')).toBe('abc');
    expect(parseBearer('Basic abc')).toBeNull();
    expect(parseBearer('Bearer a b')).toBeNull();
    expect(tokensEqual('abc', 'abc')).toBe(true);
    expect(tokensEqual('abc', 'abd')).toBe(false);
    expect(tokensEqual('ab', 'abc')).toBe(false);
  });
});

describe('token', () => {
  it('generates 32 random bytes as base64url', () => {
    const t = generateToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(t, 'base64url')).toHaveLength(32);
    expect(generateToken()).not.toBe(t);
  });

  it('writes an owner-only token file and reads it back', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ani-os-token-'));
    try {
      const p = join(dir, 'sub', 'mcp-token');
      await writeTokenFile(p, 'tok');
      expect((await stat(p)).mode & 0o777).toBe(0o600);
      expect(await readTokenFile(p)).toBe('tok');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('clientConfig', () => {
  it('builds Claude Code HTTP, Claude Desktop stdio and generic snippets', () => {
    const c = clientConfig({ token: 'T0K' });
    expect(c.url).toBe('http://127.0.0.1:7457/mcp');
    expect(c.claudeCode.config).toEqual({
      mcpServers: { 'founder-os': { type: 'http', url: c.url, headers: { Authorization: 'Bearer T0K' } } },
    });
    expect(JSON.parse(c.claudeCode.text)).toEqual(c.claudeCode.config);
    expect(c.claudeCode.command).toBe(
      "claude mcp add --transport http founder-os http://127.0.0.1:7457/mcp --header 'Authorization: Bearer T0K'",
    );
    expect(c.claudeDesktop.config.mcpServers['founder-os']).toEqual({
      command: DEFAULT_SHIM_COMMAND,
      args: [DEFAULT_SHIM_PATH],
      env: { ELECTRON_RUN_AS_NODE: '1', ANI_OS_MCP_URL: c.url, ANI_OS_MCP_TOKEN: 'T0K' },
    });
    expect(c.http.config.headers.Authorization).toBe('Bearer T0K');
  });

  it('uses a token file and custom runtime when given', () => {
    const c = clientConfig({
      port: 9000,
      token: 'T0K',
      serverName: 'ani',
      shim: { path: '/x/founder-os-mcp.cjs', command: 'node', tokenFile: '/x/mcp-token' },
    });
    expect(c.stdio.config).toEqual({
      command: 'node',
      args: ['/x/founder-os-mcp.cjs'],
      env: { ANI_OS_MCP_URL: 'http://127.0.0.1:9000/mcp', ANI_OS_MCP_TOKEN_FILE: '/x/mcp-token' },
    });
    expect(c.stdio.text).not.toContain('T0K');
    expect(Object.keys(c.claudeDesktop.config.mcpServers)).toEqual(['ani']);
  });
});
