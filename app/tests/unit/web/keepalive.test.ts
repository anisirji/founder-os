import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineCommand } from '@core/bus/types';
import { createWebController, setWebController, type WebController } from '@core/web/controller';
import { createTestEnv, expectOk, type TestEnv } from '../../helpers/db';

/** Long /api/run calls (a chat turn with tools) keep the tunnel alive instead of hitting Cloudflare's 524. */
let release: (() => void) | null = null;
const slow = defineCommand({
  name: 'test_web_slow',
  description: 'Waits until the test releases it (test only).',
  input: z.object({ fail: z.boolean().optional() }),
  output: z.object({ done: z.boolean() }),
  mutates: false,
  run: async (_ctx, input) => {
    await new Promise<void>((r) => (release = r));
    if (input.fail) throw new Error('boom');
    return { done: true };
  },
});

let env: TestEnv;
let ctl: WebController;
let dir: string;
let port: number;
let cookie: string;

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Promise<{ res: IncomingMessage; body: Promise<string> }>((resolve, reject) => {
    const r = request(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path,
        headers: {
          host: `localhost:${port}`,
          origin: `http://localhost:${port}`,
          'x-founder-os': '1',
          'content-type': 'application/json',
          ...headers,
        },
      },
      (res) => {
        let b = '';
        res.on('data', (c: Buffer) => (b += c.toString()));
        resolve({ res, body: new Promise((done) => res.on('end', () => done(b))) });
      },
    );
    r.on('error', reject);
    r.end(JSON.stringify(body));
  });
}

beforeEach(async () => {
  env = createTestEnv({ extraCommands: [slow] });
  dir = mkdtempSync(join(tmpdir(), 'fos-keepalive-'));
  mkdirSync(join(dir, 'renderer'));
  writeFileSync(join(dir, 'renderer', 'index.html'), '<!doctype html><title>app</title>');
  ctl = createWebController({
    db: env.db,
    bus: env.bus,
    events: env.events,
    rendererDir: join(dir, 'renderer'),
    localPortOverride: 0,
    keepAliveMs: 40,
  });
  setWebController(ctl);
  await env.bus.runRaw('set_preference', {
    key: 'web',
    value: {
      enabled: true,
      hostname: null,
      localPort: null,
      ownerEmail: null,
      access: { teamDomain: null, aud: null },
    },
  });
  await ctl.sync();
  port = ctl.status().local.port!;
  const { code } = expectOk(await env.bus.runRaw('create_web_pairing_code', {}, { actor: 'user' })) as {
    code: string;
  };
  const { res, body } = await post('/auth/device/trust', { code, deviceName: 'Phone', password: '4821' });
  expect(res.statusCode, await body).toBe(200);
  const set = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  cookie = set.find((c) => c.startsWith('__Host-fos_session='))!.split(';')[0]!;
});

afterEach(async () => {
  release = null;
  setWebController(null);
  await ctl.stop();
  env.close();
  rmSync(dir, { recursive: true, force: true });
});

const waitFor = async (cond: () => boolean) => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(cond()).toBe(true);
};

describe('/api/run keep-alive', () => {
  it('answers fast commands as before (no leading whitespace)', async () => {
    const { res, body } = await post('/api/run', { name: 'ping', input: {} }, { cookie });
    expect(res.statusCode).toBe(200);
    expect((await body).startsWith('{')).toBe(true);
  });

  it('sends headers and spaces while a long command runs, then the result; JSON.parse reads it as usual', async () => {
    const { res, body } = await post('/api/run', { name: 'test_web_slow', input: {} }, { cookie });
    // headers arrived while the command is still running
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(([] as string[]).concat(res.headers['set-cookie'] ?? [])[0]).toMatch(/^__Host-fos_session=/);
    await waitFor(() => release !== null);
    await new Promise((r) => setTimeout(r, 120)); // a few keep-alive spaces
    release!();
    const text = await body;
    expect(text).toMatch(/^ {2,}\{/);
    expect(JSON.parse(text)).toMatchObject({ ok: true, data: { done: true } });
  });

  it('a failure after the headers went out is still a 200 result envelope', async () => {
    const { res, body } = await post(
      '/api/run',
      { name: 'test_web_slow', input: { fail: true } },
      { cookie },
    );
    expect(res.statusCode).toBe(200);
    await waitFor(() => release !== null);
    release!();
    const parsed = JSON.parse(await body) as { ok: boolean; error?: { code: string } };
    expect(parsed.ok).toBe(false);
    expect(parsed.error?.code).toBeTruthy();
  });
});
