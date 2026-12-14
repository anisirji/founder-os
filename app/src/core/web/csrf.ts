import type { IncomingMessage } from 'node:http';

/**
 * CSRF protection for `/api/*` and state-changing `/auth/*` requests (DECISIONS §35), on top of SameSite=Strict
 * cookies: (1) a custom request header (a cross-site form or image cannot send one, and a cross-site fetch with it
 * needs a CORS preflight this server never grants), and (2) the request must come from the app's own origin
 * (`Origin`, or `Sec-Fetch-Site: same-origin` when a browser leaves Origin out).
 */
export const CSRF_HEADER = 'x-founder-os';
export const CSRF_VALUE = '1';

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** null = allowed; otherwise the reason it was refused. */
export function checkCsrf(
  req: IncomingMessage,
  expectedOrigin: string,
  opts: { requireHeader?: boolean } = {},
): string | null {
  if ((opts.requireHeader ?? true) && one(req.headers[CSRF_HEADER]) !== CSRF_VALUE)
    return 'missing_csrf_header';
  return checkSameOrigin(req, expectedOrigin);
}

/** Same-origin check only (used for GET streams / downloads, which cannot carry a custom header). */
export function checkSameOrigin(req: IncomingMessage, expectedOrigin: string): string | null {
  const origin = one(req.headers.origin);
  if (origin !== undefined) return origin === expectedOrigin ? null : 'cross_origin';
  const site = one(req.headers['sec-fetch-site']);
  if (site === undefined || site === 'same-origin' || site === 'none') return null;
  return 'cross_site';
}
