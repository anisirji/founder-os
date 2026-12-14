import { EventEmitter } from 'node:events';
import type { AniEventName, AniEvents } from '@shared/events';

/**
 * Main-process event hub. Everything emitted here is also forwarded to every renderer window
 * (electron/ipc.ts) and can be observed with `window.ani.on(name, cb)`.
 */
export interface EventHub {
  emit<E extends AniEventName>(event: E, payload: AniEvents[E]): void;
  on<E extends AniEventName>(event: E, cb: (payload: AniEvents[E]) => void): () => void;
  /** Observe every event (used by the IPC forwarder). */
  onAny(cb: (event: AniEventName, payload: unknown) => void): () => void;
}

export function createEventHub(): EventHub {
  const ee = new EventEmitter();
  ee.setMaxListeners(100);
  const ANY = Symbol('any');
  return {
    emit(event, payload) {
      ee.emit(event, payload);
      ee.emit(ANY, event, payload);
    },
    on(event, cb) {
      ee.on(event, cb as (p: unknown) => void);
      return () => ee.off(event, cb as (p: unknown) => void);
    },
    onAny(cb) {
      ee.on(ANY, cb);
      return () => ee.off(ANY, cb);
    },
  };
}
