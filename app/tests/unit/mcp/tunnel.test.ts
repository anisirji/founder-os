import { writeFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cloudflaredArgs,
  parseQuickTunnelUrl,
  TunnelManager,
  type TunnelStatus,
} from '@core/mcp/tunnel/tunnel';
import { installCloudflared, installedBinaryPath, resolveCloudflared } from '@core/mcp/tunnel/cloudflared';
import { alive, fakeBinary, fakeSpawn, launches, tmpDir, waitFor } from './fakeTunnel';

vi.setConfig({ testTimeout: 20_000 });

const managers: TunnelManager[] = [];
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(managers.splice(0).map((m) => m.stop()));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function make(
  o: Partial<ConstructorParameters<typeof TunnelManager>[0]> & { env?: Record<string, string> } = {},
) {
  const dir = tmpDir();
  dirs.push(dir);
  const log = join(dir, 'launches.jsonl');
  const statuses: TunnelStatus[] = [];
  const { env, ...rest } = o;
  const m = new TunnelManager({
    binary: fakeBinary(),
    mode: 'quick',
    localPort: 7458,
    spawn: fakeSpawn({ FAKE_CF_LOG: log, ...env }),
    backoff: { initialMs: 50, maxMs: 200 },
    onStatus: (s) => statuses.push(s),
    ...rest,
  });
  managers.push(m);
  return { m, dir, log, statuses };
}

describe('cloudflared log parsing + args', () => {
  it('extracts the quick tunnel URL from the boxed log line', () => {
    expect(
      parseQuickTunnelUrl(
        '2026-12-14T10:00:00Z INF |  https://quiet-river-maple-stone.trycloudflare.com                     |',
      ),
    ).toBe('https://quiet-river-maple-stone.trycloudflare.com');
    expect(parseQuickTunnelUrl('INF Requesting new quick Tunnel on trycloudflare.com...')).toBeNull();
    expect(parseQuickTunnelUrl('https://api.trycloudflare.com/tunnel')).toBeNull();
  });

  it('builds quick and named arguments (token never in argv)', () => {
    expect(cloudflaredArgs({ mode: 'quick', localPort: 7458, metricsPort: 20241 })).toEqual([
      'tunnel',
      '--no-autoupdate',
      '--metrics',
      '127.0.0.1:20241',
      '--url',
      'http://127.0.0.1:7458',
    ]);
    const named = cloudflaredArgs({ mode: 'named', localPort: 7458, metricsPort: 1, configPath: '/x.yml' });
    expect(named).toEqual([
      'tunnel',
      '--config',
      '/x.yml',
      '--no-autoupdate',
      '--metrics',
      '127.0.0.1:1',
      '--url',
      'http://127.0.0.1:7458',
      'run',
    ]);
  });
});

describe('TunnelManager with a fake cloudflared', () => {
  it('starts, parses the URL, goes online, and stops the process', async () => {
    const { m, log } = make();
    await m.start();
    const st = await waitFor(() => (m.status().state === 'online' ? m.status() : null), 5000, 'online');
    expect(st.url).toMatch(/^https:\/\/fake-[a-z0-9]+-tunnel\.trycloudflare\.com$/);
    expect(st.pid).toBeGreaterThan(0);
    const [first] = launches(log);
    expect(first!.args).toContain('--url');
    expect(first!.args).toContain('http://127.0.0.1:7458');
    await m.stop();
    expect(m.status()).toMatchObject({ state: 'stopped', url: null, pid: null });
    await waitFor(() => !alive(first!.pid), 3000, 'process exit');
  });

  it('restarts after a crash with backoff and gets a new quick URL', async () => {
    const dir = tmpDir();
    dirs.push(dir);
    const { m, log, statuses } = make({
      env: { FAKE_CF_CRASH_ONCE_FILE: join(dir, 'crashed'), FAKE_CF_CRASH_AFTER_MS: '300' },
    });
    await m.start();
    const firstUrl = (await waitFor(() => m.status().state === 'online' && m.status().url, 5000, 'online'))!;
    await waitFor(() => statuses.some((s) => s.state === 'error'), 5000, 'error after crash');
    expect(statuses.find((s) => s.state === 'error')!.error).toMatch(
      /exited \(code 3\).*simulated crash.*Retrying/,
    );
    await waitFor(() => m.status().state === 'online' && m.status().restarts === 1, 5000, 'back online');
    expect(m.status().url).not.toBe(firstUrl);
    expect(launches(log)).toHaveLength(2);
  });

  it('keeps retrying when cloudflared fails to start', async () => {
    const { m, log, statuses } = make({ env: { FAKE_CF_MODE: 'fail' } });
    await m.start();
    await waitFor(() => launches(log).length >= 3, 5000, 'three attempts');
    const err = statuses.find((x) => x.state === 'error');
    expect(err!.error).toMatch(/429 Too Many Requests/);
    expect(statuses.filter((x) => x.state === 'error').length).toBeGreaterThanOrEqual(2);
    await m.stop();
    const n = launches(log).length;
    await new Promise((r) => setTimeout(r, 400));
    expect(launches(log).length).toBe(n); // no retries after stop
  });

  it('times out a start that never connects', async () => {
    const { m } = make({ env: { FAKE_CF_MODE: 'hang' }, startTimeoutMs: 300 });
    await m.start();
    await waitFor(() => m.status().state === 'error', 5000, 'timeout error');
    expect(m.status().error).toMatch(/timed out/);
  });

  it('on resume keeps a tunnel that is ready, restarts one that is not', async () => {
    const dir = tmpDir();
    dirs.push(dir);
    const ready = join(dir, 'ready');
    const { m, log } = make({
      env: { FAKE_CF_READY_FILE: ready },
      resumeProbe: { attempts: 2, intervalMs: 50 },
    });
    await m.start();
    const url = await waitFor(() => m.status().state === 'online' && m.status().url, 5000, 'online');
    await m.onResume();
    expect(m.status().url).toBe(url);
    expect(launches(log)).toHaveLength(1);

    writeFileSync(ready, 'down');
    await m.onResume();
    await waitFor(() => launches(log).length === 2, 5000, 'restart');
    rmSync(ready);
    await waitFor(() => m.status().state === 'online', 5000, 'online again');
    expect(m.status().url).not.toBe(url);
  });

  it('named mode passes the token through the environment and uses the hostname', async () => {
    const { m, log } = make({ mode: 'named', hostname: 'mcp.example.com', token: 'tok-secret' });
    await m.start();
    await waitFor(() => m.status().state === 'online', 5000, 'online');
    expect(m.status().url).toBe('https://mcp.example.com');
    const [l] = launches(log);
    expect(l!.token).toBe('tok-secret');
    expect(l!.args.join(' ')).not.toContain('tok-secret');
    expect(l!.args).toContain('run');
  });

  it('named mode refuses to start without a token or hostname', async () => {
    const { m, log } = make({ mode: 'named', hostname: 'mcp.example.com', token: null });
    await m.start();
    expect(m.status()).toMatchObject({ state: 'error' });
    expect(launches(log)).toHaveLength(0);
  });
});

describe('cloudflared install', () => {
  it('rejects a download whose SHA-256 does not match', async () => {
    const dir = tmpDir();
    dirs.push(dir);
    await expect(
      installCloudflared({
        userData: dir,
        platform: 'darwin-arm64',
        download: async () => new Uint8Array([1, 2, 3]),
        extract: async () => {
          throw new Error('must not extract');
        },
      }),
    ).rejects.toThrow(/Checksum mismatch/);
    expect(existsSync(installedBinaryPath(dir))).toBe(false);
  });

  it('installs a verified archive and resolves it before system copies', async () => {
    const dir = tmpDir();
    dirs.push(dir);
    mkdirSync(join(dir, 'bin'), { recursive: true });
    const bytes = new Uint8Array([9, 9, 9]);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    let url = '';
    const path = await installCloudflared({
      userData: dir,
      platform: 'test-os',
      assets: { 'test-os': { file: 'cloudflared-test.tgz', sha256 } },
      download: async (u) => ((url = u), bytes),
      extract: async (_tgz, into) => writeFileSync(join(into, 'cloudflared'), '#!/bin/sh\n'),
    });
    expect(url).toMatch(
      /^https:\/\/github\.com\/cloudflare\/cloudflared\/releases\/download\/.+\/cloudflared-test\.tgz$/,
    );
    expect(path).toBe(installedBinaryPath(dir));
    expect(resolveCloudflared({ userData: dir, candidates: [] })).toEqual({ path, source: 'installed' });
    expect(resolveCloudflared({ userData: dir, preferencePath: join(dir, 'missing') })).toBeNull();
  });
});
