/**
 * E2E test hook (QA SELECTORS.md "ANI_AI_MOCK"): with `ANI_TEST_HOOKS=1` and `ANI_AI_MOCK=<file.json>`, every AI
 * HTTP call goes to a scripted fetch instead of the network, and fake keys stand in for missing ones. The file
 * is an ordered list of `{ "match": "<substring of url + body>", "status"?: 200, "response": {...} }`; each entry
 * answers one request. The file is read at the first request, so a test may write it after launch (e.g. with ids
 * it created). Requests are recorded in `globalThis.__aniTest.ai.requests()`. Never active otherwise.
 * When the app streams (chat), a scripted response is sent as the provider's event stream, cut into small text
 * deltas; `"stream": { "chunk": 4, "delayMs": 150 }` on an entry slows it down so a test can see partial text.
 */
import { readFileSync } from 'node:fs';
import { sseResponse, type SseOptions } from './testStream';

interface MockEntry {
  match: string;
  status?: number;
  response: unknown;
  stream?: SseOptions;
}

export interface AiTestMock {
  fetch: typeof globalThis.fetch;
  requests: { url: string; model: string | null }[];
}

export function aiTestMockFromEnv(env: NodeJS.ProcessEnv = process.env): AiTestMock | null {
  if (env.ANI_TEST_HOOKS !== '1' || !env.ANI_AI_MOCK) return null;
  const file = env.ANI_AI_MOCK;
  let loaded: MockEntry[] | null = null;
  const load = () => (loaded ??= JSON.parse(readFileSync(file, 'utf8')) as MockEntry[]);
  const used = new Set<number>();
  const requests: AiTestMock['requests'] = [];
  const fetchImpl = async (input: unknown, init?: { body?: unknown }): Promise<Response> => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
    if (url.startsWith('data:')) return globalThis.fetch(url);
    const body = typeof init?.body === 'string' ? init.body : '';
    let model: string | null = null;
    let stream = false;
    try {
      const parsed = JSON.parse(body) as { model?: string; stream?: boolean };
      model = parsed.model ?? null;
      stream = parsed.stream === true;
    } catch {
      /* multipart (transcription) */
    }
    requests.push({ url, model });
    const entries = load();
    const i = entries.findIndex((e, k) => !used.has(k) && `${url}\n${body}`.includes(e.match));
    if (i < 0)
      return new Response(JSON.stringify({ error: { message: 'ANI_AI_MOCK: no scripted response' } }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    used.add(i);
    const status = entries[i]!.status ?? 200;
    if (stream && status === 200) return sseResponse(url, entries[i]!.response, entries[i]!.stream);
    return new Response(JSON.stringify(entries[i]!.response), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  };
  const mock = { fetch: fetchImpl as unknown as typeof globalThis.fetch, requests };
  const g = globalThis as { __aniTest?: Record<string, unknown> };
  g.__aniTest = { ...g.__aniTest, ai: { requests: () => [...requests] } };
  return mock;
}
