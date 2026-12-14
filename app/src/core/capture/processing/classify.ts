import { CapReachedError, CaptureError, FatalError, NeedsKeyError, RetryableError } from '../errors.js';

export type ErrorClass = 'needs_key' | 'cap' | 'retryable' | 'fatal';

const NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'ENETDOWN',
  'EHOSTUNREACH',
  'EPIPE',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

const RETRYABLE_NAMES = new Set([
  'AbortError',
  'TimeoutError',
  'APIConnectionError',
  'APIConnectionTimeoutError',
]);

function prop<T>(err: unknown, key: string): T | undefined {
  return err && typeof err === 'object' && key in err
    ? ((err as Record<string, unknown>)[key] as T)
    : undefined;
}

/**
 * Classify an error thrown by an injected AI function.
 * Prefer throwing NeedsKeyError / RetryableError / FatalError explicitly;
 * the HTTP-status and network-code heuristics are a fallback for raw SDK errors.
 * Unknown errors are treated as retryable (bounded by maxAttempts).
 */
export function classifyError(err: unknown): ErrorClass {
  if (err instanceof NeedsKeyError) return 'needs_key';
  if (err instanceof CapReachedError) return 'cap';
  if (err instanceof FatalError || err instanceof CaptureError) return 'fatal';
  if (err instanceof RetryableError) return 'retryable';
  const explicit = prop<boolean>(err, 'retryable');
  if (explicit === true) return 'retryable';
  if (explicit === false) return 'fatal';

  const status = prop<number>(err, 'status') ?? prop<number>(err, 'statusCode');
  if (typeof status === 'number') {
    if (status === 401) return 'needs_key';
    if (status === 408 || status === 409 || status === 425 || status === 429 || status >= 500)
      return 'retryable';
    if (status >= 400) return 'fatal';
  }
  const code = prop<string>(err, 'code') ?? prop<string>(prop(err, 'cause'), 'code');
  if (code && NETWORK_CODES.has(code)) return 'retryable';
  const name = prop<string>(err, 'name');
  if (name && RETRYABLE_NAMES.has(name)) return 'retryable';
  return 'retryable';
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

export interface BackoffOptions {
  baseMs?: number;
  maxMs?: number;
  /** 0..1 random source (inject for tests). */
  random?: () => number;
}

/** Exponential backoff with ±20 % jitter. attempt is 1-based. */
export function backoffMs(attempt: number, opts: BackoffOptions = {}): number {
  const base = opts.baseMs ?? 15_000;
  const max = opts.maxMs ?? 15 * 60_000;
  const raw = Math.min(max, base * 2 ** Math.max(0, attempt - 1));
  const r = (opts.random ?? Math.random)();
  return Math.round(raw * (0.8 + 0.4 * r));
}
