/* eslint-disable @typescript-eslint/no-explicit-any */
import { sseResponse, type SseOptions } from '@core/ai/testStream';
/**
 * HTTP-level mock for both SDKs: inject as `fetch`. Each request is matched against a queue of
 * responders (FIFO). Captures every request (url, method, headers, parsed JSON body).
 */
export interface CapturedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: any;
  rawBody: unknown;
}

export type Responder =
  | { status?: number; json: unknown; headers?: Record<string, string> }
  | { throws: Error }
  | ((req: CapturedRequest) => Response | Promise<Response>);

export interface MockFetch {
  fetch: typeof globalThis.fetch;
  requests: CapturedRequest[];
  push(...r: Responder[]): void;
  remaining(): number;
}

export function mockFetch(initial: Responder[] = []): MockFetch {
  const queue: Responder[] = [...initial];
  const requests: CapturedRequest[] = [];

  const fn = async (input: any, init?: any): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    // The OpenAI SDK probes `fetch('data:,')` to detect FormData support; let it through.
    if (url.startsWith('data:')) return globalThis.fetch(url);
    const headers: Record<string, string> = {};
    const h = new Headers(init?.headers ?? {});
    h.forEach((v, k) => (headers[k] = v));
    let body: any = undefined;
    const rawBody = init?.body;
    if (typeof rawBody === 'string') {
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = rawBody;
      }
    }
    const req: CapturedRequest = { url, method: init?.method ?? 'GET', headers, body, rawBody };
    requests.push(req);
    const next = queue.shift();
    if (!next) throw new Error(`mockFetch: no responder left for ${req.method} ${url}`);
    if (typeof next === 'function') return next(req);
    if ('throws' in next) throw next.throws;
    return new Response(JSON.stringify(next.json), {
      status: next.status ?? 200,
      headers: { 'content-type': 'application/json', ...(next.headers ?? {}) },
    });
  };

  return {
    fetch: fn as unknown as typeof globalThis.fetch,
    requests,
    push: (...r) => queue.push(...r),
    remaining: () => queue.length,
  };
}

// ---------------------------------------------------------------------------
// Response builders
// ---------------------------------------------------------------------------

let n = 0;

export function anthropicMsg(
  content: any[],
  opts: {
    stop_reason?: string;
    model?: string;
    usage?: Partial<Record<string, number>>;
    stop_details?: any;
  } = {},
) {
  return {
    json: {
      id: `msg_${++n}`,
      type: 'message',
      role: 'assistant',
      model: opts.model ?? 'claude-opus-5-5',
      content,
      stop_reason: opts.stop_reason ?? (content.some((c) => c.type === 'tool_use') ? 'tool_use' : 'end_turn'),
      stop_sequence: null,
      stop_details: opts.stop_details ?? null,
      usage: {
        input_tokens: 100,
        output_tokens: 50,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
        ...opts.usage,
      },
    },
  };
}

export const aText = (text: string) => ({ type: 'text', text, citations: null });
export const aToolUse = (id: string, name: string, input: unknown) => ({ type: 'tool_use', id, name, input });

export function openaiResp(
  output: any[],
  opts: {
    status?: string;
    model?: string;
    usage?: { input?: number; output?: number; cached?: number };
    incomplete?: string;
  } = {},
) {
  return {
    json: {
      id: `resp_${++n}`,
      object: 'response',
      created_at: 1765700000,
      model: opts.model ?? 'gpt-6.2-sol',
      status: opts.status ?? 'completed',
      error: null,
      incomplete_details: opts.incomplete ? { reason: opts.incomplete } : null,
      output,
      usage: {
        input_tokens: opts.usage?.input ?? 200,
        output_tokens: opts.usage?.output ?? 40,
        total_tokens: (opts.usage?.input ?? 200) + (opts.usage?.output ?? 40),
        input_tokens_details: { cached_tokens: opts.usage?.cached ?? 0, cache_write_tokens: 0 },
        output_tokens_details: { reasoning_tokens: 0 },
      },
    },
  };
}

export const oText = (text: string) => ({
  type: 'message',
  id: `msg_${++n}`,
  role: 'assistant',
  status: 'completed',
  content: [{ type: 'output_text', text, annotations: [] }],
});
export const oRefusal = (refusal: string) => ({
  type: 'message',
  id: `msg_${++n}`,
  role: 'assistant',
  status: 'completed',
  content: [{ type: 'refusal', refusal }],
});
export const oCall = (call_id: string, name: string, args: unknown) => ({
  type: 'function_call',
  id: `fc_${++n}`,
  call_id,
  name,
  arguments: typeof args === 'string' ? args : JSON.stringify(args),
  status: 'completed',
});
export const oReasoning = () => ({
  type: 'reasoning',
  id: `rs_${++n}`,
  summary: [],
  encrypted_content: 'enc',
});

/**
 * Streams a builder's response (`anthropicMsg` / `openaiResp`) as the provider's SSE event stream, like the real
 * API does for `stream: true`. The request is checked to really ask for a stream.
 */
export function streamed(r: { json: unknown }, o: SseOptions = {}): Responder {
  return (req) => {
    if (req.body?.stream !== true) throw new Error(`expected a streaming request to ${req.url}`);
    return sseResponse(req.url, r.json, o);
  };
}
