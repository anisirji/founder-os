import type { AniBridge } from '@shared/bridge';
import type { CommandResult } from '@shared/result';
import { decodeWire, encodeWire } from './wire';

/**
 * Browser implementation of `window.ani` (DECISIONS §34): the web version at https://os.example.com runs the same
 * React UI against the same command bus on the Mac. `run` → `POST /api/run` (CSRF header, session cookie),
 * `on` → one EventSource on `/api/events` with reconnect; after a reconnect every query is refreshed (events may
 * have been missed). Desktop-only commands are answered in the page by registered intercepts (src/ui/web/desktopOnly.ts).
 * Selected at runtime by src/ui/web/install.ts only when there is no Electron preload.
 */
export const CSRF_HEADER = 'x-founder-os';

export type Intercept = (input: unknown) => Promise<CommandResult<unknown>> | CommandResult<unknown>;
export type ConnectionState = 'connecting' | 'online' | 'reconnecting';

export interface WebBridgeOptions {
  fetch?: typeof fetch;
  EventSource?: typeof EventSource;
  /** session ended (401 / signed_out): go to the sign-in page */
  onSignedOut?: () => void;
  /** event stream came back after a gap: refresh everything */
  onResync?: () => void;
  onConnection?: (s: ConnectionState) => void;
  setTimeout?: (fn: () => void, ms: number) => unknown;
}

export interface WebBridge extends AniBridge {
  /** answer a command in the page instead of on the Mac */
  intercept(name: string, fn: Intercept): void;
  /** deliver an event to page listeners as if the Mac had sent it */
  emitLocal(event: string, payload: unknown): void;
  close(): void;
}

export const ok = <T>(data: T): CommandResult<T> => ({ ok: true, data, changes: [] });
export const fail = (code: string, message: string): CommandResult<never> => ({
  ok: false,
  error: { code, message },
});

const UNREACHABLE = "Can't reach Founder OS on your Mac. Is it on and awake?";

export function createWebBridge(o: WebBridgeOptions = {}): WebBridge {
  const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const ES = o.EventSource ?? (typeof EventSource !== 'undefined' ? EventSource : undefined);
  const later = o.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const intercepts = new Map<string, Intercept>();
  const listeners = new Map<string, Set<(p: unknown) => void>>();
  let es: EventSource | null = null;
  let closed = false;
  let backoff = 1000;
  let hadGap = false;
  let signedOut = false;

  const signOut = () => {
    if (signedOut) return;
    signedOut = true;
    o.onSignedOut?.();
  };

  function dispatch(name: string, payload: unknown) {
    listeners.get(name)?.forEach((cb) => {
      try {
        cb(payload);
      } catch (err) {
        console.error(`[ani] listener for ${name} failed`, err);
      }
    });
  }

  async function stillSignedIn(): Promise<boolean | null> {
    try {
      const r = await doFetch('/auth/status', { credentials: 'same-origin' });
      if (!r.ok) return null;
      return ((await r.json()) as { signedIn?: boolean }).signedIn === true;
    } catch {
      return null;
    }
  }

  function connect() {
    if (closed || !ES || es) return;
    const src = new ES('/api/events');
    es = src;
    o.onConnection?.(hadGap ? 'reconnecting' : 'connecting');
    src.addEventListener('ready', () => {
      backoff = 1000;
      o.onConnection?.('online');
      if (hadGap) o.onResync?.();
      hadGap = false;
    });
    src.addEventListener('signed_out', () => signOut());
    src.onmessage = (m: MessageEvent<string>) => {
      try {
        const msg = decodeWire(JSON.parse(m.data)) as { name: string; payload: unknown };
        dispatch(msg.name, msg.payload);
      } catch {
        /* ignore malformed frames */
      }
    };
    src.onerror = () => {
      hadGap = true;
      o.onConnection?.('reconnecting');
      if (src.readyState !== 2 /* CLOSED */) return; // the browser retries by itself
      src.close();
      es = null;
      void stillSignedIn().then((s) => {
        if (s === false) return signOut();
        later(connect, backoff);
        backoff = Math.min(backoff * 2, 30_000);
      });
    };
  }

  return {
    async run(name, input) {
      const ic = intercepts.get(String(name));
      if (ic) {
        try {
          return await ic(input ?? {});
        } catch (e) {
          return fail('internal', (e as Error).message || 'Something went wrong');
        }
      }
      let res: Response;
      try {
        res = await doFetch('/api/run', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json', [CSRF_HEADER]: '1' },
          body: JSON.stringify({ name: String(name), input: encodeWire(input ?? {}) }),
        });
      } catch {
        return fail('unavailable', UNREACHABLE);
      }
      if (res.status === 401) {
        signOut();
        return fail('unauthorized', 'You were signed out.');
      }
      const type = res.headers.get('content-type') ?? '';
      if (!type.includes('application/json')) return fail('unavailable', UNREACHABLE);
      const body = (await res.json()) as unknown;
      if (!res.ok) {
        const msg = (body as { error?: string })?.error;
        return fail(
          res.status === 429 ? 'rate_limited' : 'forbidden',
          typeof msg === 'string' ? msg : UNREACHABLE,
        );
      }
      return decodeWire(body) as CommandResult<unknown>;
    },
    on(event, cb) {
      const set = listeners.get(event) ?? new Set();
      set.add(cb as (p: unknown) => void);
      listeners.set(event, set);
      connect();
      return () => {
        set.delete(cb as (p: unknown) => void);
      };
    },
    intercept(name, fn) {
      intercepts.set(name, fn);
    },
    emitLocal: dispatch,
    close() {
      closed = true;
      es?.close();
      es = null;
    },
  };
}

/** True in the browser version (set by src/ui/web/install.ts; never in Electron or unit tests). */
export function isWeb(): boolean {
  return (globalThis as { __aniWeb?: boolean }).__aniWeb === true;
}
