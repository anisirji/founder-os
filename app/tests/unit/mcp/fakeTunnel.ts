import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { SpawnFn, TunnelBinary } from '@core/mcp/tunnel/tunnel';

export const FAKE_CLOUDFLARED = resolve(import.meta.dirname, 'fixtures/fake-cloudflared.mjs');

export function fakeBinary(): TunnelBinary {
  return { command: process.execPath, prefixArgs: [FAKE_CLOUDFLARED] };
}

/** spawn that adds FAKE_CF_* env vars (the manager builds the rest of the env itself). */
export function fakeSpawn(extra: Record<string, string> = {}): SpawnFn {
  return (cmd, args, opts) => spawn(cmd, args, { ...opts, env: { ...opts.env, ...extra } });
}

export function tmpDir(): string {
  return mkdtempSync(join(tmpdir(), 'anios-fakecf-'));
}

export function launches(logFile: string): Array<{ args: string[]; token: string | null; pid: number }> {
  if (!existsSync(logFile)) return [];
  return readFileSync(logFile, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { args: string[]; token: string | null; pid: number });
}

export async function waitFor<T>(
  fn: () => T | undefined | null | false,
  ms = 5000,
  label = 'condition',
): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
