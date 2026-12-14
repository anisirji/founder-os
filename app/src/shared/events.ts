import type { Actor } from './result';

/** Payload of `db:changed`, emitted after every committed mutating command. */
export interface DbChangedEvent {
  batchId: string;
  command: string;
  actor: Actor;
  /** distinct table names touched, e.g. ["tasks", "plan_blocks"] */
  entities: string[];
  changeCount: number;
}

/**
 * Events main → renderer (window.ani.on). Extend by declaration merging from your own file:
 *
 *   declare module '@shared/events' { interface AniEvents { 'checkin:due': { checkinId: string } } }
 */
export interface AniEvents {
  'db:changed': DbChangedEvent;
  /** main asks the renderer to navigate, e.g. from the tray menu */
  'ui:navigate': { path: string };
  /** a secret was set/deleted (name only — never the value) */
  'secrets:changed': { name: string };
  /** a job finished or failed (type + id only) */
  'jobs:updated': { id: string; type: string; status: string };
}

export type AniEventName = keyof AniEvents & string;
