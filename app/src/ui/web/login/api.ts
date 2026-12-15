import { CSRF_HEADER } from '../../lib/webBridge';

/** /auth/* calls of the sign-in page (same origin, CSRF header). */
export interface AuthStatus {
  signedIn: boolean;
  passkeys: number;
  rpId: string;
  accessEmail: string | null;
  /** this browser is remembered without a passkey: sign in with its password */
  browser: { deviceName: string } | null;
}

export class AuthError extends Error {
  constructor(
    message: string,
    readonly reason?: string,
  ) {
    super(message);
  }
}

/**
 * The status the Mac inlined into the page (`<meta name="fos-auth">`, src/core/web/pages.ts), so the right form shows
 * without a round trip; null when missing or malformed (then ask `GET /auth/status`).
 */
export function inlineStatus(doc: Document = document): AuthStatus | null {
  const raw = doc.querySelector<HTMLMetaElement>('meta[name="fos-auth"]')?.content;
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as AuthStatus;
    return typeof s === 'object' && s && typeof s.signedIn === 'boolean' && typeof s.passkeys === 'number'
      ? s
      : null;
  } catch {
    return null;
  }
}

export async function authStatus(): Promise<AuthStatus> {
  const r = await fetch('/auth/status', { credentials: 'same-origin' });
  if (!r.ok) throw new AuthError(await errorText(r));
  return (await r.json()) as AuthStatus;
}

async function errorText(r: Response): Promise<string> {
  try {
    const b = (await r.json()) as { error?: string; detail?: string };
    return [b.error, b.detail].filter(Boolean).join(': ') || `HTTP ${r.status}`;
  } catch {
    return r.status >= 500 ? "Can't reach Founder OS on your Mac. Is it on and awake?" : `HTTP ${r.status}`;
  }
}

export async function authPost<T>(path: string, body: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', [CSRF_HEADER]: '1' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new AuthError("Can't reach Founder OS on your Mac. Is it on and awake?");
  }
  if (!r.ok) {
    let reason: string | undefined;
    try {
      reason = ((await r.clone().json()) as { reason?: string }).reason;
    } catch {
      /* not JSON */
    }
    throw new AuthError(await errorText(r), reason);
  }
  return (await r.json()) as T;
}

/** A readable default name for this device, e.g. "iPhone · Safari". */
export function guessDeviceName(ua = navigator.userAgent): string {
  const device = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Macintosh/.test(ua)
          ? 'Mac'
          : /Windows/.test(ua)
            ? 'Windows PC'
            : 'Browser';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /CriOS|Chrome\//.test(ua)
      ? 'Chrome'
      : /FxiOS|Firefox\//.test(ua)
        ? 'Firefox'
        : /Safari\//.test(ua)
          ? 'Safari'
          : '';
  return browser ? `${device} · ${browser}` : device;
}
