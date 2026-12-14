import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Who is calling, for commands run from a web session (`/api/run`). Commands such as get_web_status use it to
 * mark "this browser"; create_web_pairing_code records that the code came from a passkey session.
 */
export interface WebRequestContext {
  sessionId: string;
  passkeyId: string;
}

const store = new AsyncLocalStorage<WebRequestContext>();

export const runInWebContext = <T>(ctx: WebRequestContext, fn: () => T): T => store.run(ctx, fn);
export const webRequestContext = (): WebRequestContext | null => store.getStore() ?? null;
