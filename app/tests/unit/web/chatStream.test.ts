/**
 * Web version: a streamed AI reply reaches the browser over `GET /api/events` while its `POST /api/run` (chat_send)
 * is still pending: two separate connections on the real local web server (HTTP/1.1), as the browser uses them.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request, type ClientRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ChatStreamPayload } from '@shared/chat';
import { initAi, resetAi } from '@core/ai/runtime';
import type { AiService, ToolTurnResult } from '@core/ai/service';
import type { ChatStreamEvent } from '@core/ai/types';
import { setChatRuntime } from '@core/chat/bus';
import { createWebController, setWebController, type WebController } from '@core/web/controller';
import { createTestEnv, expectOk, type TestEnv } from '../../helpers/db';
import { SoftAuthenticator } from '../../helpers/softAuthenticator';

vi.setConfig({ testTimeout: 20_000 });

let env: TestEnv;
let ctl: WebController;
let dir: string;
let port: number;
let origin: string;
let turn: { emit(e: ChatStreamEvent): void; finish(text: string): void } | null = null;

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  let settled = false;
  const done = new Promise<{ status: number; headers: Record<string, unknown>; body: string }>(
    (resolve, reject) => {
      const r = request(
        {
          host: '127.0.0.1',
          port,
          method: 'POST',
          path,
          headers: { host: `localhost:${port}`, 'content-type': 'application/json', ...headers },
        },
        (resp) => {
          let b = '';
          resp.on('data', (c: Buffer) => (b += c.toString()));
          resp.on('end', () => {
            settled = true;
            resolve({ status: resp.statusCode ?? 0, headers: resp.headers, body: b });
          });
        },
      );
      r.on('error', reject);
      r.write(JSON.stringify(body));
      r.end();
    },
  );
  return { done, settled: () => settled };
}

beforeEach(async () => {
  env = createTestEnv({ now: new Date('2026-12-14T04:00:00.000Z') });
  dir = mkdtempSync(join(tmpdir(), 'fos-web-stream-'));
  const renderer = join(dir, 'renderer');
  mkdirSync(join(renderer, 'assets'), { recursive: true });
  writeFileSync(join(renderer, 'index.html'), '<!doctype html><title>app</title>');
  writeFileSync(join(renderer, 'weblogin.html'), '<!doctype html><title>login</title>');
  ctl = createWebController({
    db: env.db,
    bus: env.bus,
    events: env.events,
    rendererDir: renderer,
    userData: () => join(dir, 'data'),
    localPortOverride: 0,
    notify: () => {},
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
  origin = `http://localhost:${port}`;

  // chat with a scripted AI turn the test drives
  setChatRuntime({ bus: env.bus, db: env.db, events: env.events });
  turn = null;
  const service = {
    gate: { assertAllowed: async () => {} },
    chat: (_h: unknown, _t: unknown, opts: { onStream?: (e: ChatStreamEvent) => void } = {}) =>
      new Promise<ToolTurnResult>((resolve) => {
        turn = {
          emit: (e) => opts.onStream?.(e),
          finish: (text) =>
            resolve({
              text,
              toolCalls: [],
              pendingConfirmations: [],
              usage: { input_tokens: 1, output_tokens: 1, model: 'm', calls: 1, est_cost_usd: 0 },
              finish: 'end',
              batchId: 'b1',
              executor: {} as ToolTurnResult['executor'],
            }),
        };
      }),
  } as unknown as AiService;
  initAi({ db: env.db, bus: env.bus, overrides: { service } });
});

afterEach(async () => {
  resetAi();
  setChatRuntime(null);
  setWebController(null);
  await ctl.stop();
  env.close();
  rmSync(dir, { recursive: true, force: true });
});

async function signIn(): Promise<string> {
  const auth = new SoftAuthenticator();
  const { code } = expectOk(await env.bus.runRaw('create_web_pairing_code', {}, { actor: 'user' })) as {
    code: string;
  };
  const csrf = { 'x-founder-os': '1', origin };
  const opt = await post('/auth/passkey/register/options', { code, deviceName: 'Phone' }, csrf).done;
  const o = JSON.parse(opt.body) as { ceremonyId: string; options: never; grant: string };
  const ver = await post(
    '/auth/passkey/register/verify',
    { ceremonyId: o.ceremonyId, grant: o.grant, response: auth.register(o.options, origin) },
    csrf,
  ).done;
  expect(ver.status, ver.body).toBe(200);
  return ([] as string[]).concat((ver.headers['set-cookie'] as string[]) ?? [])[0]!.split(';')[0]!;
}

it('chat:stream events arrive over SSE while chat_send is still running, then the POST resolves', async () => {
  const cookie = await signIn();

  // the browser's event stream
  const frames: { name: string; payload: ChatStreamPayload }[] = [];
  let sse: ClientRequest | null = null;
  const headers = await new Promise<Record<string, unknown>>((resolve) => {
    sse = request(
      { host: '127.0.0.1', port, path: '/api/events', headers: { host: `localhost:${port}`, cookie } },
      (resp) => {
        let buf = '';
        resp.on('data', (c: Buffer) => {
          buf += c.toString();
          let i: number;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const frame = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const data = /^data: (.*)$/m.exec(frame)?.[1];
            if (data) frames.push(JSON.parse(data) as { name: string; payload: ChatStreamPayload });
          }
        });
        resolve(resp.headers);
      },
    );
    sse.end();
  });
  // unbuffered through proxies / Cloudflare
  expect(headers['content-type']).toContain('text/event-stream');
  expect(headers['cache-control']).toContain('no-transform');
  expect(headers['x-accel-buffering']).toBe('no');

  const run = post(
    '/api/run',
    { name: 'chat_send', input: { text: 'what should I do now?', streamId: 'browser-1' } },
    { 'x-founder-os': '1', origin, cookie },
  );
  await vi.waitFor(() => expect(turn).not.toBeNull());
  turn!.emit({ type: 'text', step: 0, text: 'Next: the ' });
  turn!.emit({ type: 'tool', step: 0, name: 'get_day_plan' });
  turn!.emit({ type: 'text', step: 1, text: 'login fix.' });

  const stream = () => frames.filter((f) => f.name === 'chat:stream').map((f) => f.payload);
  await vi.waitFor(() => expect(stream().map((p) => p.type)).toEqual(['start', 'text', 'tool', 'text']));
  expect(run.settled()).toBe(false); // the request is still pending
  expect(stream().every((p) => p.streamId === 'browser-1')).toBe(true);
  expect(stream().flatMap((p) => (p.type === 'text' ? [p.text] : []))).toEqual(['Next: the ', 'login fix.']);

  turn!.finish('Next: the login fix.');
  const res = await run.done;
  const out = JSON.parse(res.body) as { ok: boolean; data: { assistantMessageId: string } };
  expect(out.ok).toBe(true);
  await vi.waitFor(() => expect(stream().at(-1)?.type).toBe('end'));
  (sse as ClientRequest | null)?.destroy();
});
