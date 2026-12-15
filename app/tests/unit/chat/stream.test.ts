import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatStreamPayload } from '@shared/chat';
import { initAi, resetAi } from '@core/ai/runtime';
import { setChatRuntime } from '@core/chat/bus';
import { createChatStream, STREAM_INTERVAL_MS, toolLabel } from '@core/chat/stream';
import { WEB_SKIPPED_EVENTS } from '@core/web/policy';
import { createTestEnv, expectOk, type TestEnv } from '../../helpers/db';
import { aText, aToolUse, anthropicMsg, mockFetch, streamed, type MockFetch } from '../ai/helpers/mockFetch';

describe('createChatStream (coalescing)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup() {
    const out: ChatStreamPayload[] = [];
    const s = createChatStream({ streamId: 's1', threadId: 't1', emit: (p) => void out.push(p) });
    return { s, out };
  }
  const texts = (out: ChatStreamPayload[]) =>
    out.flatMap((p) => (p.type === 'text' ? [`${p.step}:${p.text}`] : []));

  it('sends the first delta at once, then at most one text event per interval', () => {
    const { s, out } = setup();
    s.start();
    s.push({ type: 'text', step: 0, text: 'He' });
    expect(texts(out)).toEqual(['0:He']);
    // 100 deltas in one interval → one event
    for (let i = 0; i < 100; i++) s.push({ type: 'text', step: 0, text: 'l' });
    expect(texts(out)).toEqual(['0:He']);
    vi.advanceTimersByTime(STREAM_INTERVAL_MS);
    expect(texts(out)).toEqual(['0:He', `0:${'l'.repeat(100)}`]);

    // a steady token stream for 1 s stays within ~1000/interval events
    const before = out.length;
    for (let ms = 0; ms < 1000; ms += 5) {
      s.push({ type: 'text', step: 0, text: 'x' });
      vi.advanceTimersByTime(5);
    }
    expect(out.length - before).toBeLessThanOrEqual(Math.ceil(1000 / STREAM_INTERVAL_MS) + 1);
    expect(out.length - before).toBeGreaterThan(5);
  });

  it('a tool call, a new step and the end flush buffered text first, keeping the order', () => {
    const { s, out } = setup();
    s.start();
    s.push({ type: 'text', step: 0, text: 'Let me ' });
    s.push({ type: 'text', step: 0, text: 'check.' }); // buffered
    s.push({ type: 'tool', step: 0, name: 'get_time_report' });
    s.push({ type: 'text', step: 1, text: 'You did ' }); // within the interval of the last flush → buffered
    s.push({ type: 'text', step: 2, text: 'Done' }); // step change flushes step 1 first
    s.end();
    s.push({ type: 'text', step: 2, text: 'ignored after end' });
    vi.runAllTimers();
    expect(
      out.map(({ type, ...rest }) => [type, 'text' in rest ? rest.text : 'label' in rest ? rest.label : '']),
    ).toEqual([
      ['start', ''],
      ['text', 'Let me '],
      ['text', 'check.'],
      ['tool', 'get time report'],
      ['text', 'You did '],
      ['text', 'Done'],
      ['end', ''],
    ]);
    expect(out.map((p) => p.seq)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(out.every((p) => p.streamId === 's1' && p.threadId === 't1')).toBe(true);
  });

  it('nothing is sent before start or after end; a failing emitter is ignored', () => {
    const out: ChatStreamPayload[] = [];
    const s = createChatStream({
      streamId: 's',
      threadId: 't',
      emit: (p) => {
        out.push(p);
        throw new Error('listener bug');
      },
    });
    s.push({ type: 'text', step: 0, text: 'early' });
    s.end();
    expect(out).toEqual([]);
    s.start();
    s.push({ type: 'text', step: 0, text: 'ok' });
    s.end();
    s.end();
    expect(out.map((p) => p.type)).toEqual(['start', 'text', 'end']);
    expect(toolLabel('create_task')).toBe('create task');
  });
});

describe('chat_send streams an AI reply as chat:stream events', () => {
  let env: TestEnv;
  let m: MockFetch;
  beforeEach(() => {
    env = createTestEnv({ now: new Date('2026-12-14T04:00:00.000Z') });
    m = mockFetch();
    setChatRuntime({ bus: env.bus, db: env.db, events: env.events });
    initAi({ db: env.db, bus: env.bus, now: () => env.clock.now, deps: { fetch: m.fetch, maxRetries: 0 } });
    env.platform.secrets.set('anthropic.api_key', 'test-key');
  });
  afterEach(() => {
    resetAi();
    setChatRuntime(null);
    env.close();
  });

  it('start → text → tool → (the AI write) → text → end, then the persisted message; result unchanged', async () => {
    m.push(
      streamed(
        anthropicMsg([
          aText('Adding it.'),
          aToolUse('tu_1', 'create_task', { title: 'Fix login', estimateMin: 90 }),
        ]),
        { chunk: 3 },
      ),
      streamed(anthropicMsg([aText('Added **Fix login** (90m).')]), { chunk: 4 }),
    );
    const out = expectOk(
      await env.bus.run('chat_send', { text: 'please add fix login, 90 minutes', streamId: 'web-1' }),
    );
    expect(out.route).toBe('ai');

    // the order of everything the renderer hears
    const log = env.emitted.flatMap((e) => {
      if (e.event === 'chat:stream') {
        const p = e.payload as ChatStreamPayload;
        return [p.type === 'tool' ? `tool:${p.name}` : p.type === 'text' ? `text:${p.step}` : p.type];
      }
      if (e.event === 'db:changed') {
        const p = e.payload as { command: string; actor: string };
        return [`${p.command}:${p.actor}`];
      }
      return [];
    });
    const squashed = log.filter((l, i) => l !== log[i - 1]);
    expect(squashed).toEqual([
      'chat_write:system', // thread + user message
      'start',
      'text:0',
      'tool:create_task',
      'create_task:ai',
      'text:1',
      'end',
      'chat_write:system', // assistant message
    ]);

    const stream = env.emitted
      .filter((e) => e.event === 'chat:stream')
      .map((e) => e.payload as ChatStreamPayload);
    expect(stream.every((p) => p.streamId === 'web-1' && p.threadId === out.threadId)).toBe(true);
    expect(stream.map((p) => p.seq)).toEqual(stream.map((_, i) => i));
    const textOf = (step: number) =>
      stream.map((p) => (p.type === 'text' && p.step === step ? p.text : '')).join('');
    expect(textOf(0)).toBe('Adding it.');
    expect(textOf(1)).toBe('Added **Fix login** (90m).');
    expect(stream.find((p) => p.type === 'tool')).toMatchObject({ label: 'create task', step: 0 });

    // the persisted reply is exactly what the non-streaming path stores
    const thread = expectOk(await env.bus.run('chat_get_thread', { id: out.threadId }));
    const reply = thread.messages.find((x) => x.id === out.assistantMessageId)!;
    expect(reply.text).toBe('Added **Fix login** (90m).');
    expect(reply.undoToken).not.toBeNull();
    expect(reply.cards.some((c) => c.kind === 'rows')).toBe(true);
  });

  it('errors end the stream and become the usual error card', async () => {
    m.push({ status: 500, json: { type: 'error', error: { type: 'api_error', message: 'boom' } } });
    const out = expectOk(await env.bus.run('chat_send', { text: 'what is up?', streamId: 's2' }));
    const types = env.emitted
      .filter((e) => e.event === 'chat:stream')
      .map((e) => (e.payload as ChatStreamPayload).type);
    expect(types).toEqual(['start', 'end']);
    const thread = expectOk(await env.bus.run('chat_get_thread', { id: out.threadId }));
    expect(thread.messages.at(-1)!.cards[0]).toMatchObject({ kind: 'error' });
  });

  it('without a streamId (or a local command) nothing streams and requests are not streamed', async () => {
    m.push(anthropicMsg([aText('Hello.')]));
    expectOk(await env.bus.run('chat_send', { text: 'say hello' }));
    expectOk(await env.bus.run('chat_send', { text: 'add task fix login 90m Learning', streamId: 's3' }));
    expect(env.emitted.filter((e) => e.event === 'chat:stream')).toEqual([]);
    expect(m.requests.map((r) => r.body.stream)).toEqual([undefined]);
  });

  it('web clients get chat:stream (it is not a skipped desktop-only event)', () => {
    expect(WEB_SKIPPED_EVENTS.has('chat:stream')).toBe(false);
  });
});
