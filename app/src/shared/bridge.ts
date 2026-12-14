import type { AniEventName, AniEvents } from './events';
import type { CommandResult } from './result';

/** The ONLY API the preload exposes, as `window.ani`. */
export interface AniBridge {
  run(name: string, input?: unknown): Promise<CommandResult<unknown>>;
  on<E extends AniEventName>(event: E, cb: (payload: AniEvents[E]) => void): () => void;
}

export const IPC_RUN = 'ani:run';
export const IPC_EVENT = 'ani:event';
