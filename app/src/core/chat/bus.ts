import type { CommandBus } from '../bus/bus';
import { CommandError } from '../bus/types';
import type { Db } from '../db/client';
import type { EventHub } from '../events';

/**
 * The chat commands orchestrate other commands (local route, AI turn, message persistence as actor `system`),
 * so they need the bus. `chat.service.ts` installs it at boot; tests call `setChatRuntime`. `events` (optional)
 * carries the live `chat:stream` progress of AI turns; without it replies arrive whole.
 */
export interface ChatRuntime {
  bus: CommandBus;
  db: Db;
  events?: EventHub;
}

let current: ChatRuntime | null = null;

export function setChatRuntime(rt: ChatRuntime | null): void {
  current = rt;
}

export function getChatRuntime(): ChatRuntime {
  if (!current) throw new CommandError('unavailable', 'The chat service is not running yet');
  return current;
}
