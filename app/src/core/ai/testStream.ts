/**
 * Test-only: turns a complete provider response (the JSON the non-streaming API returns) into the Server-Sent Events
 * the streaming API would send, so scripted responses (ANI_AI_MOCK, unit tests) also work when the app streams.
 * Text is cut into `chunk`-character deltas; `delayMs` waits before each event after the first (to watch partial
 * text arrive in the UI). Never used outside tests.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface SseOptions {
  /** characters per text delta (default 6) */
  chunk?: number;
  /** wait before each event after the first (default 0) */
  delayMs?: number;
}

type Sse = { event: string; data: unknown };

function pieces(text: string, size: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out.length ? out : [''];
}

/** Anthropic Messages stream for a full message object. */
export function anthropicEvents(message: any, o: SseOptions = {}): Sse[] {
  const size = Math.max(1, o.chunk ?? 6);
  const usage = message.usage ?? {};
  const ev: Sse[] = [
    {
      event: 'message_start',
      data: {
        type: 'message_start',
        message: {
          ...message,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          stop_details: null,
          usage: { ...usage, output_tokens: 1 },
        },
      },
    },
  ];
  (message.content ?? []).forEach((block: any, index: number) => {
    if (block.type === 'text') {
      ev.push({
        event: 'content_block_start',
        data: {
          type: 'content_block_start',
          index,
          content_block: { type: 'text', text: '', citations: null },
        },
      });
      for (const text of pieces(block.text ?? '', size))
        ev.push({
          event: 'content_block_delta',
          data: { type: 'content_block_delta', index, delta: { type: 'text_delta', text } },
        });
    } else if (block.type === 'tool_use') {
      ev.push({
        event: 'content_block_start',
        data: { type: 'content_block_start', index, content_block: { ...block, input: {} } },
      });
      ev.push({
        event: 'content_block_delta',
        data: {
          type: 'content_block_delta',
          index,
          delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input ?? {}) },
        },
      });
    } else {
      ev.push({
        event: 'content_block_start',
        data: { type: 'content_block_start', index, content_block: block },
      });
    }
    ev.push({ event: 'content_block_stop', data: { type: 'content_block_stop', index } });
  });
  ev.push({
    event: 'message_delta',
    data: {
      type: 'message_delta',
      delta: {
        stop_reason: message.stop_reason ?? 'end_turn',
        stop_sequence: message.stop_sequence ?? null,
        stop_details: message.stop_details ?? null,
      },
      usage: { output_tokens: usage.output_tokens ?? 0 },
    },
  });
  ev.push({ event: 'message_stop', data: { type: 'message_stop' } });
  return ev;
}

/** OpenAI Responses stream for a full response object. */
export function openaiEvents(response: any, o: SseOptions = {}): Sse[] {
  const size = Math.max(1, o.chunk ?? 6);
  let seq = 0;
  const e = (type: string, rest: Record<string, unknown>): Sse => ({
    event: type,
    data: { type, sequence_number: seq++, ...rest },
  });
  const pending = { ...response, status: 'in_progress', output: [], usage: null };
  const ev: Sse[] = [e('response.created', { response: pending })];
  (response.output ?? []).forEach((item: any, output_index: number) => {
    if (item.type === 'message') {
      ev.push(e('response.output_item.added', { output_index, item: { ...item, content: [] } }));
      (item.content ?? []).forEach((c: any, content_index: number) => {
        if (c.type !== 'output_text') return;
        for (const delta of pieces(c.text ?? '', size))
          ev.push(
            e('response.output_text.delta', {
              item_id: item.id,
              output_index,
              content_index,
              delta,
              logprobs: [],
            }),
          );
      });
    } else if (item.type === 'function_call') {
      ev.push(e('response.output_item.added', { output_index, item: { ...item, arguments: '' } }));
    } else {
      ev.push(e('response.output_item.added', { output_index, item }));
    }
    ev.push(e('response.output_item.done', { output_index, item }));
  });
  const done =
    response.status === 'incomplete'
      ? 'response.incomplete'
      : response.status === 'failed'
        ? 'response.failed'
        : 'response.completed';
  ev.push(e(done, { response }));
  return ev;
}

/** Wire format; every event is its own `event:`/`data:` record. */
export function sseBody(events: Sse[], o: SseOptions = {}): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  let i = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (i >= events.length) return controller.close();
      if (i > 0 && o.delayMs) await new Promise((r) => setTimeout(r, o.delayMs));
      const { event, data } = events[i++]!;
      controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
    },
  });
}

/** A streaming HTTP response for the given full response JSON (provider picked from the request URL). */
export function sseResponse(url: string, json: unknown, o: SseOptions = {}, status = 200): Response {
  const events = url.includes('anthropic') ? anthropicEvents(json, o) : openaiEvents(json, o);
  return new Response(sseBody(events, o), {
    status,
    headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' },
  });
}
