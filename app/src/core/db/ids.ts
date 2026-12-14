import { monotonicFactory } from 'ulid';

const factory = monotonicFactory();

/** Sortable unique id (ULID) for every row. Monotonic within the process. */
export function newId(now: number = Date.now()): string {
  return factory(now);
}

/** UTC ISO-8601 timestamp, the only format stored in the DB. */
export function toIso(date: Date): string {
  return date.toISOString();
}
