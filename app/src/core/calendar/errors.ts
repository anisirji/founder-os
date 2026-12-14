/** Error types and classification of Google / network failures. */

export class NotConnectedError extends Error {
  override name = 'NotConnectedError';
  constructor(message = 'Google Calendar is not connected') {
    super(message);
  }
}

export class NotConfiguredError extends Error {
  override name = 'NotConfiguredError';
  constructor(message = 'Google OAuth client ID/secret are not set in Settings') {
    super(message);
  }
}

export class ConnectCancelledError extends Error {
  override name = 'ConnectCancelledError';
}

export class ConnectTimeoutError extends Error {
  override name = 'ConnectTimeoutError';
}

export type ErrorClass =
  | 'auth' // needs reconnect: revoked/expired refresh token, missing scopes, no token
  | 'config' // client ID/secret missing
  | 'network' // offline, DNS, connection reset, timeout
  | 'gone' // 410: sync token invalid -> full resync
  | 'notFound' // 404
  | 'conflict' // 409: duplicate event id
  | 'rateLimit' // 429 / 403 rate limits
  | 'server' // 5xx
  | 'other';

const NETWORK_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'ENETUNREACH',
  'ENETDOWN',
  'EHOSTUNREACH',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_HEADERS_TIMEOUT',
  'AbortError',
  'TimeoutError',
]);

const AUTH_REASONS = new Set([
  'insufficientPermissions',
  'ACCESS_TOKEN_SCOPE_INSUFFICIENT',
  'authError',
  'invalid_grant',
  'unauthorized_client',
  'invalid_client',
  'deleted_client',
]);

const RATE_REASONS = new Set([
  'rateLimitExceeded',
  'userRateLimitExceeded',
  'quotaExceeded',
  'RATE_LIMIT_EXCEEDED',
]);

interface ErrorLike {
  name?: unknown;
  code?: unknown;
  status?: unknown;
  message?: unknown;
  cause?: unknown;
  response?: { status?: unknown; data?: unknown };
}

function asObj(v: unknown): ErrorLike | null {
  return typeof v === 'object' && v !== null ? (v as ErrorLike) : null;
}

/** Collects `reason` strings from both Calendar API errors and OAuth token-endpoint errors. */
function reasons(data: unknown): string[] {
  const out: string[] = [];
  const d = asObj(data) as Record<string, unknown> | null;
  if (!d) return out;
  if (typeof d.error === 'string') out.push(d.error); // token endpoint: { error: 'invalid_grant' }
  const e = d.error as Record<string, unknown> | undefined;
  if (e && typeof e === 'object') {
    if (typeof e.status === 'string') out.push(e.status);
    for (const it of (Array.isArray(e.errors) ? e.errors : []) as Record<string, unknown>[]) {
      if (typeof it?.reason === 'string') out.push(it.reason);
    }
    for (const it of (Array.isArray(e.details) ? e.details : []) as Record<string, unknown>[]) {
      if (typeof it?.reason === 'string') out.push(it.reason);
    }
  }
  return out;
}

function httpStatus(e: ErrorLike): number | null {
  const s = e.response?.status ?? e.status;
  if (typeof s === 'number') return s;
  if (typeof e.code === 'number' && e.code >= 400 && e.code < 600) return e.code;
  return null;
}

export function classifyError(err: unknown): ErrorClass {
  if (err instanceof NotConnectedError) return 'auth';
  if (err instanceof NotConfiguredError) return 'config';
  const e = asObj(err);
  if (!e) return 'other';

  const rs = reasons(e.response?.data);
  const msg = typeof e.message === 'string' ? e.message : '';
  if (rs.some((r) => AUTH_REASONS.has(r)) || /invalid_grant|No refresh token/i.test(msg)) return 'auth';
  if (rs.some((r) => RATE_REASONS.has(r))) return 'rateLimit';

  const status = httpStatus(e);
  if (status !== null) {
    if (status === 401) return 'auth';
    if (status === 410) return 'gone';
    if (status === 404) return 'notFound';
    if (status === 409) return 'conflict';
    if (status === 429) return 'rateLimit';
    if (status >= 500) return 'server';
    return 'other';
  }

  // No HTTP response: walk the cause chain for a network error code.
  let cur: ErrorLike | null = e;
  for (let depth = 0; cur && depth < 5; depth++) {
    const code = typeof cur.code === 'string' ? cur.code : typeof cur.name === 'string' ? cur.name : '';
    if (NETWORK_CODES.has(code)) return 'network';
    if (typeof cur.message === 'string' && /fetch failed|network|socket hang up/i.test(cur.message))
      return 'network';
    cur = asObj(cur.cause);
  }
  return 'other';
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
