import type { AniBridge } from '@shared/bridge';
import type { CommandInput, CommandName, CommandOutput } from '@shared/commands';
import type { AniEventName, AniEvents } from '@shared/events';
import type { CommandErrorShape, CommandResult } from '@shared/result';

declare global {
  interface Window {
    ani: AniBridge;
  }
}

/** Thrown by `run()` when a command returns ok:false. */
export class AniError extends Error {
  readonly code: string;
  readonly field?: string;
  constructor(err: CommandErrorShape) {
    super(err.message);
    this.name = 'AniError';
    this.code = err.code;
    if (err.field) this.field = err.field;
  }
}

/** Raw result (never throws for command errors). */
export function runResult<K extends CommandName>(
  name: K,
  input: CommandInput<K>,
): Promise<CommandResult<CommandOutput<K>>> {
  return window.ani.run(name, input) as Promise<CommandResult<CommandOutput<K>>>;
}

/** Typed command call: resolves with data, rejects with AniError. */
export async function run<K extends CommandName>(name: K, input: CommandInput<K>): Promise<CommandOutput<K>> {
  const res = await runResult(name, input);
  if (!res.ok) throw new AniError(res.error);
  return res.data;
}

export function onEvent<E extends AniEventName>(event: E, cb: (payload: AniEvents[E]) => void): () => void {
  return window.ani.on(event, cb);
}
