import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AutoCapReachedError,
  NeedsKeyError,
  StructuredOutputError,
  backoffMs,
  classifyError,
  createAnthropicProvider,
  createOpenAIProvider,
  isRetryable,
} from '@core/ai/index.js';
import { mockFetch, type Responder } from './helpers/mockFetch.js';

async function anthropicError(r: Responder) {
  const m = mockFetch([r]);
  const p = createAnthropicProvider({ apiKey: 'k', fetch: m.fetch, maxRetries: 0 });
  return p.chat({ system: 's', messages: [{ role: 'user', content: 'hi' }] }).catch((e) => e);
}

async function openaiError(r: Responder) {
  const m = mockFetch([r]);
  const p = createOpenAIProvider({ apiKey: 'k', fetch: m.fetch, maxRetries: 0 });
  return p.structured({ system: 's', input: 'x', schema: z.object({ a: z.string() }) }).catch((e) => e);
}

describe('classifyError', () => {
  it('429 is retryable and honours retry-after', async () => {
    const err = await anthropicError({
      status: 429,
      json: { type: 'error', error: { type: 'rate_limit_error', message: 'slow' } },
      headers: { 'retry-after': '7' },
    });
    const c = classifyError(err);
    expect(c).toMatchObject({ kind: 'retryable', code: 'rate_limited', status: 429, retryAfterMs: 7000 });
  });

  it('5xx and 529 overloaded are retryable', async () => {
    expect(
      classifyError(
        await anthropicError({
          status: 529,
          json: { type: 'error', error: { type: 'overloaded_error', message: 'busy' } },
        }),
      ).kind,
    ).toBe('retryable');
    expect(classifyError(await openaiError({ status: 503, json: { error: { message: 'down' } } })).kind).toBe(
      'retryable',
    );
  });

  it('400 and 401 are fatal', async () => {
    expect(
      classifyError(
        await anthropicError({
          status: 400,
          json: { type: 'error', error: { type: 'invalid_request_error', message: 'bad' } },
        }),
      ),
    ).toMatchObject({ kind: 'fatal', status: 400 });
    expect(
      classifyError(await openaiError({ status: 401, json: { error: { message: 'nope' } } })),
    ).toMatchObject({ kind: 'fatal', code: 'auth' });
  });

  it('network failures are retryable (both SDKs)', async () => {
    const e1 = await anthropicError({
      throws: Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }),
    });
    const e2 = await openaiError({ throws: new TypeError('fetch failed') });
    expect(isRetryable(e1)).toBe(true);
    expect(isRetryable(e2)).toBe(true);
    const raw = Object.assign(new Error('socket'), { code: 'ECONNRESET' });
    expect(classifyError(raw).kind).toBe('retryable');
  });

  it('own errors map to queue states', () => {
    expect(classifyError(new NeedsKeyError('openai')).kind).toBe('needs_key');
    expect(classifyError(new AutoCapReachedError(50)).kind).toBe('cap_reached');
    expect(classifyError(new StructuredOutputError('x', '{}')).kind).toBe('fatal');
    const abort = new Error('aborted');
    abort.name = 'AbortError';
    expect(classifyError(abort).kind).toBe('aborted');
  });
});

describe('backoffMs', () => {
  it('grows exponentially, is capped, and honours retry-after', () => {
    const mid = () => 1; // max jitter
    expect(backoffMs(1, { random: mid })).toBe(2000);
    expect(backoffMs(3, { random: mid })).toBe(8000);
    expect(backoffMs(30, { random: mid })).toBe(30 * 60_000);
    expect(backoffMs(1, { random: () => 0, retryAfterMs: 9000 })).toBe(9000);
  });
});
