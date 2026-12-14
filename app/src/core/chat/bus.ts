import type { CommandBus } from '../bus/bus';
import { CommandError } from '../bus/types';
import type { Db } from '../db/client';

/**
 * The chat commands orchestrate other commands (local route, AI turn, message persistence as actor `system`),
 * so they need the bus. `chat.service.ts` installs it at boot; tests call `setChatRuntime`.
 */
let current: { bus: CommandBus; db: Db } | null = null;

export function setChatRuntime(rt: { bus: CommandBus; db: Db } | null): void {
  current = rt;
}

export function getChatRuntime(): { bus: CommandBus; db: Db } {
  if (!current) throw new CommandError('unavailable', 'The chat service is not running yet');
  return current;
}
