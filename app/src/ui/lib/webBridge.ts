import type { AniBridge } from '@shared/bridge';
import type { CommandResult } from '@shared/result';
import { decodeWire, encodeWire } from './wire';

/**
 * Browser implementation of `window.ani` (DECISIONS §34): the web version at https://os.example.com runs the same
 * React UI against the same command bus on the Mac. `run` → `POST /api/run` (CSRF header, session cookie),
 * `on` → one EventSource on `/api/events` with reconnect; after a reconnect every query is refreshed (events may
 * have been missed). Desktop-only commands are answered in the page by registered intercepts (src/ui/web/desktopOnly.ts).
 * Results the page already carries (`boot`, see readBoot) answer the first call of those commands without a request.
 * Selected at runtime by src/ui/web/install.ts only when there is no Electron preload.
 */
export const CSRF_HEADER = 'x-founder-os';

export type Intercept = (input: unknown) => Promise<CommandResult<unknown>> | CommandResult<unknown>;
/**
 * Live link to the Mac: `connecting` (first time), `online` (event stream up), `reconnecting` (just dropped, retrying
 * right away), `offline` (a retry failed or the device is offline; retrying with backoff up to 30 s).
 */
export type ConnectionState = 'connecting' | 'online' | 'reconnecting' | 'offline';

export interface WebBridgeOptions {
  fetch?: typeof fetch;
  EventSource?: typeof EventSource;
  /** session ended (401 / signed_out): go to the sign-in page (calls made after this never settle: the page leaves) */
  onSignedOut?: () => void;
  /** event stream came back after a gap: refresh everything */
  onResync?: () => void;
  onConnection?: (s: ConnectionState) => void;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
  /** wire-encoded results by command name (readBoot): the first call of each with empty input is answered from here */
  boot?: Record<string, unknown>;
}

export interface WebBridge extends AniBridge {
  /** answer a command in the page instead of on the Mac */
  intercept(name: string, fn: Intercept): void;
  /** deliver an event to page listeners as if the Mac had sent it */
  emitLocal(event: string, payload: unknown): void;
  close(): void;
}

/** The HTTPS bridge's own controls for the live link (the demo bridge has no link). */
export interface LiveWebBridge extends WebBridge {
  /**
   * Try the Mac now (Retry button, device back online, app back in the foreground). `fresh`: also replace a stream
   * that looks fine — after the page slept, events may have been missed — and refresh everything once it is back.
   */
  reconnectNow(o?: { fresh?: boolean }): void;
  /** the device went offline: stop the stream; a slow backoff retry (or reconnectNow) brings it back */
  setOffline(): void;
  connection(): ConnectionState;
}

export const ok = <T>(data: T): CommandResult<T> => ({ ok: true, data, changes: [] });
export const fail = (code: string, message: string): CommandResult<never> => ({
  ok: false,
  error: { code, message },
});

const UNREACHABLE = "Can't reach Founder OS on your Mac. Is it on and awake?";

declare global {
  interface Window {
    /** boot results from the sign-in response when the sign-in page starts the app in place (web/login/enter.ts) */
    __fosBoot?: unknown;
  }
}

/**
 * Command results the Mac sent along with the page, so the first screen skips a round trip (src/core/web/pages.ts):
 * the sign-in response's `boot` when the app started in place, else the app shell's `<meta name="fos-boot">`.
 */
export function readBoot(w: Window = window): Record<string, unknown> {
  let raw = w.__fosBoot;
  delete w.__fosBoot;
  if (raw === undefined) {
    const content = w.document.querySelector<HTMLMetaElement>('meta[name="fos-boot"]')?.content;
    try {
      raw = content ? JSON.parse(content) : undefined;
    } catch {
      raw = undefined;
    }
  }
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

const isEmptyInput = (input: unknown) =>
  input == null || (typeof input === 'object' && !Array.isArray(input) && !Object.keys(input).length);

export function createWebBridge(o: WebBridgeOptions = {}): LiveWebBridge {
  const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const ES = o.EventSource ?? (typeof EventSource !== 'undefined' ? EventSource : undefined);
  const later = o.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const cancel = o.clearTimeout ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const intercepts = new Map<string, Intercept>();
  const listeners = new Map<string, Set<(p: unknown) => void>>();
  const boot = new Map(Object.entries(o.boot ?? {}));
  let es: EventSource | null = null;
  let closed = false;
  let backoff = 1000;
  let hadGap = false;
  let signedOut = false;
  let state: ConnectionState = 'connecting';
  let retry: unknown = null;
  let announced = false;

  const setState = (s: ConnectionState) => {
    if (s === state && announced) return;
    announced = true;
    state = s;
    o.onConnection?.(s);
  };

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

  function drop() {
    if (retry !== null) cancel(retry);
    retry = null;
    es?.close();
    es = null;
  }

  /** next try after the current backoff (1 s, 2 s, 4 s … 30 s) */
  function scheduleRetry() {
    if (retry !== null) cancel(retry);
    retry = later(() => {
      retry = null;
      connect();
    }, backoff);
    backoff = Math.min(backoff * 2, 30_000);
  }

  function connect() {
    if (closed || signedOut || !ES || es) return;
    const src = new ES('/api/events');
    es = src;
    setState(hadGap ? (state === 'offline' ? 'offline' : 'reconnecting') : 'connecting');
    src.addEventListener('ready', () => {
      if (es !== src) return;
      backoff = 1000;
      setState('online');
      if (hadGap) o.onResync?.();
      hadGap = false;
    });
    src.addEventListener('signed_out', () => signOut());
    src.onmessage = (m: MessageEvent<string>) => {
      if (es !== src) return;
      boot.clear(); // something changed on the Mac: the page's copies may be stale
      try {
        const msg = decodeWire(JSON.parse(m.data)) as { name: string; payload: unknown };
        dispatch(msg.name, msg.payload);
      } catch {
        /* ignore malformed frames */
      }
    };
    src.onerror = () => {
      if (es !== src) return;
      hadGap = true;
      // first drop after being online: "reconnecting"; a failed retry: "offline"
      setState(state === 'online' ? 'reconnecting' : 'offline');
      if (src.readyState !== 2 /* CLOSED */) return; // the browser retries by itself
      src.close();
      es = null;
      void stillSignedIn().then((s) => {
        if (s === false) return signOut();
        if (es || closed) return; // reconnectNow already started a new try
        setState('offline');
        scheduleRetry();
      });
    };
  }

  /** a request could not reach the Mac: the stream may be dead without the browser noticing yet */
  function unreachable() {
    if (state === 'online') reconnectNow({ fresh: true });
    else if (state === 'reconnecting') setState('offline');
  }

  function reconnectNow(r: { fresh?: boolean } = {}) {
    if (closed || signedOut) return;
    if (es && state === 'online' && !r.fresh) return;
    if (es && state === 'online') hadGap = true;
    drop();
    backoff = 1000;
    connect();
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
      const pre = boot.get(String(name));
      if (pre !== undefined && isEmptyInput(input)) {
        boot.delete(String(name));
        return decodeWire(pre) as CommandResult<unknown>;
      }
      // signed out: the page is on its way to the sign-in screen; no error toasts for the calls still in flight
      if (signedOut) return new Promise<never>(() => {});
      let res: Response;
      try {
        res = await doFetch('/api/run', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json', [CSRF_HEADER]: '1' },
          body: JSON.stringify({ name: String(name), input: encodeWire(input ?? {}) }),
        });
      } catch {
        unreachable();
        return fail('unavailable', UNREACHABLE);
      }
      if (res.status === 401) {
        signOut();
        return new Promise<never>(() => {});
      }
      const type = res.headers.get('content-type') ?? '';
      if (!type.includes('application/json')) {
        unreachable(); // Cloudflare's error page: the tunnel or the Mac is down
        return fail('unavailable', UNREACHABLE);
      }
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        unreachable(); // cut off mid-response
        return fail('unavailable', UNREACHABLE);
      }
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
    reconnectNow,
    setOffline() {
      if (closed || signedOut) return;
      drop();
      hadGap = true;
      setState('offline');
      scheduleRetry();
    },
    connection: () => state,
    close() {
      closed = true;
      drop();
    },
  };
}

/** True in the browser version (set by src/ui/web/install.ts; never in Electron or unit tests). */
export function isWeb(): boolean {
  return (globalThis as { __aniWeb?: boolean }).__aniWeb === true;
}
