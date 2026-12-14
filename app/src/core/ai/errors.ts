import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import type { ProviderName } from './types.js';

/** Base class for every error this package throws on purpose. */
export class AiError extends Error {
  readonly code: string;
  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
  }
}

/** A required API key is missing. Inbox audio items go to status `needs_key`. */
export class NeedsKeyError extends AiError {
  readonly provider: ProviderName;
  constructor(provider: ProviderName, message?: string) {
    super(
      'needs_key',
      message ??
        (provider === 'openai'
          ? 'An OpenAI API key is needed. Add one in Settings → AI, then press Retry.'
          : 'An Anthropic API key is needed. Add one in Settings → AI, then press Retry.'),
    );
    this.provider = provider;
  }
}

/** The daily automatic-request cap is reached. Manual requests still work. */
export class AutoCapReachedError extends AiError {
  readonly cap: number;
  constructor(cap: number) {
    super('auto_cap_reached', `Daily automatic AI limit reached (${cap}). Use Process to run it manually.`);
    this.cap = cap;
  }
}

/** The model declined the request (Anthropic stop_reason "refusal" / OpenAI refusal content). */
export class AiRefusalError extends AiError {
  readonly category: string | null;
  constructor(message: string, category: string | null = null) {
    super('refusal', message);
    this.category = category;
  }
}

/** Structured output did not validate, even after the repair attempt(s). */
export class StructuredOutputError extends AiError {
  readonly issues: string;
  readonly raw: string;
  constructor(issues: string, raw: string) {
    super('invalid_output', `AI output did not match the expected shape: ${issues}`);
    this.issues = issues;
    this.raw = raw;
  }
}

/** The model hit the output-token limit before finishing. */
export class OutputTruncatedError extends AiError {
  constructor() {
    super('max_tokens', 'AI output was cut off (output token limit).');
  }
}

export class UnsupportedMediaError extends AiError {
  constructor(mime: string) {
    super('unsupported_media', `Unsupported media type for AI input: ${mime}. Convert to PNG/JPEG first.`);
  }
}

export class InvalidToolDefinitionError extends AiError {
  constructor(message: string) {
    super('invalid_tool', message);
  }
}

// ---------------------------------------------------------------------------
// Classification for the job queue
// ---------------------------------------------------------------------------

export type ErrorKind =
  /** Network / 408 / 409 / 429 / 5xx / overloaded: retry with backoff. */
  | 'retryable'
  /** Bad request, auth failure, invalid output, refusal: do not retry automatically. */
  | 'fatal'
  /** Missing key: park the job (status `needs_key`) until a key is added. */
  | 'needs_key'
  /** Auto cap reached: park until tomorrow or a manual run. */
  | 'cap_reached'
  /** User/caller aborted. */
  | 'aborted';

export interface ErrorClassification {
  kind: ErrorKind;
  code: string;
  message: string;
  status?: number;
  /** Server-suggested wait (Retry-After), if any. */
  retryAfterMs?: number;
}

const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504, 529]);
const NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EPIPE',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
]);

function readRetryAfter(headers: unknown): number | undefined {
  if (!headers || typeof (headers as Headers).get !== 'function') return undefined;
  const h = headers as Headers;
  const ms = h.get('retry-after-ms');
  if (ms && !Number.isNaN(Number(ms))) return Number(ms);
  const s = h.get('retry-after');
  if (!s) return undefined;
  if (!Number.isNaN(Number(s))) return Number(s) * 1000;
  const date = Date.parse(s);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

function networkCode(err: unknown): string | undefined {
  let cur: unknown = err;
  for (let i = 0; i < 5 && cur; i++) {
    const code = (cur as { code?: unknown }).code;
    if (typeof code === 'string' && NETWORK_CODES.has(code)) return code;
    cur = (cur as { cause?: unknown }).cause;
  }
  return undefined;
}

/** Classify any error thrown by this package or the SDKs. */
export function classifyError(err: unknown): ErrorClassification {
  const message = err instanceof Error ? err.message : String(err);

  if (err instanceof NeedsKeyError) return { kind: 'needs_key', code: err.code, message };
  if (err instanceof AutoCapReachedError) return { kind: 'cap_reached', code: err.code, message };
  if (err instanceof AiError) return { kind: 'fatal', code: err.code, message };

  // Abort first: SDK abort errors subclass APIError.
  if (
    err instanceof Anthropic.APIUserAbortError ||
    err instanceof OpenAI.APIUserAbortError ||
    (err instanceof Error && err.name === 'AbortError')
  ) {
    return { kind: 'aborted', code: 'aborted', message };
  }

  // Connection errors (includes timeouts) are retryable.
  if (err instanceof Anthropic.APIConnectionError || err instanceof OpenAI.APIConnectionError) {
    return { kind: 'retryable', code: 'network', message };
  }

  if (err instanceof Anthropic.APIError || err instanceof OpenAI.APIError) {
    const status = err.status;
    const retryAfterMs = readRetryAfter(err.headers);
    if (status === 401 || status === 403) {
      return { kind: 'fatal', code: 'auth', message, status };
    }
    if (status !== undefined && (RETRYABLE_STATUS.has(status) || status >= 500)) {
      return {
        kind: 'retryable',
        code: status === 429 ? 'rate_limited' : 'server',
        message,
        status,
        ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      };
    }
    return { kind: 'fatal', code: 'api_error', message, ...(status !== undefined ? { status } : {}) };
  }

  const net = networkCode(err);
  if (net || (err instanceof TypeError && /fetch failed|network/i.test(message))) {
    return { kind: 'retryable', code: 'network', message };
  }

  return { kind: 'fatal', code: 'unknown', message };
}

export function isRetryable(err: unknown): boolean {
  return classifyError(err).kind === 'retryable';
}

/**
 * Exponential backoff with full jitter for the job queue.
 * attempt is 1-based. Honors retryAfterMs when larger.
 */
export function backoffMs(
  attempt: number,
  opts: { baseMs?: number; maxMs?: number; retryAfterMs?: number; random?: () => number } = {},
): number {
  const base = opts.baseMs ?? 2_000;
  const max = opts.maxMs ?? 30 * 60_000;
  const rand = opts.random ?? Math.random;
  const exp = Math.min(max, base * 2 ** Math.max(0, attempt - 1));
  const jittered = Math.round(exp / 2 + rand() * (exp / 2));
  return Math.min(max, Math.max(jittered, opts.retryAfterMs ?? 0));
}
