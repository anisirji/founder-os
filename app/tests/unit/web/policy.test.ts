import type { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import { checkCsrf, checkSameOrigin } from '@core/web/csrf';
import { isExemptPath } from '@core/web/handler';
import { WEB_BLOCKED, webBlockReason } from '@core/web/policy';
import { discoverCommands } from '@core/bus/registry';

const req = (headers: Record<string, string>) => ({ headers }) as unknown as IncomingMessage;
const ORIGIN = 'https://os.example.com';

describe('CSRF', () => {
  it('needs the custom header and the same origin', () => {
    expect(checkCsrf(req({ 'x-founder-os': '1', origin: ORIGIN }), ORIGIN)).toBeNull();
    expect(checkCsrf(req({ origin: ORIGIN }), ORIGIN)).toBe('missing_csrf_header');
    expect(checkCsrf(req({ 'x-founder-os': '1', origin: 'https://evil.example' }), ORIGIN)).toBe(
      'cross_origin',
    );
    expect(checkCsrf(req({ 'x-founder-os': '1', origin: 'null' }), ORIGIN)).toBe('cross_origin');
    expect(checkCsrf(req({ 'x-founder-os': '1', 'sec-fetch-site': 'cross-site' }), ORIGIN)).toBe(
      'cross_site',
    );
    expect(checkCsrf(req({ 'x-founder-os': '1', 'sec-fetch-site': 'same-origin' }), ORIGIN)).toBeNull();
    expect(checkSameOrigin(req({ 'sec-fetch-site': 'same-site' }), ORIGIN)).toBe('cross_site');
  });
});

describe('path exemptions', () => {
  it('leaves MCP, OAuth and well-known paths to their own auth', () => {
    for (const p of [
      '/mcp',
      '/mcp/x',
      '/oauth/authorize',
      '/oauth/token',
      '/oauth/register',
      '/.well-known/oauth-protected-resource/mcp',
    ])
      expect(isExemptPath(p), p).toBe(true);
    for (const p of [
      '/',
      '/api/run',
      '/auth/status',
      '/login',
      '/assets/x.js',
      '/mcpx',
      '/oauthx',
      '/healthz',
    ])
      expect(isExemptPath(p), p).toBe(false);
  });
});

describe('desktop-only commands on the web', () => {
  it('blocks window / recorder / Finder / secret commands and web-access settings', () => {
    for (const n of [
      'open_quick_checkin',
      'start_voice_capture',
      'reveal_in_finder',
      'set_secret',
      'restore_backup',
    ])
      expect(webBlockReason(n, {}), n).toBeTruthy();
    expect(webBlockReason('set_preference', { key: 'web', value: {} })).toMatch(/on your Mac/);
    expect(webBlockReason('set_preference', { key: 'mcp.remote', value: {} })).toBeTruthy();
    expect(webBlockReason('set_preference', { key: 'ui.theme', value: 'dark' })).toBeNull();
    expect(webBlockReason('create_task', { title: 'x' })).toBeNull();
    expect(webBlockReason('undo', {})).toBeNull();
  });

  it('only names commands that exist', () => {
    const names = new Set(discoverCommands().map((c) => c.name));
    for (const n of Object.keys(WEB_BLOCKED)) expect(names.has(n), n).toBe(true);
  });
});
