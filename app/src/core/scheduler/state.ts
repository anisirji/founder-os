import { like, lt, and, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { trackingState } from '../db/tables/tracking';

/**
 * Scheduler bookkeeping in `tracking_state` (heartbeat, suspend marker, fired reminders). Infrastructure
 * like the job queue: written directly, never change-logged, never undone (see tables/tracking.ts).
 */
export function readState(db: Db, key: string): string | null {
  return db.select().from(trackingState).where(eq(trackingState.id, key)).get()?.value ?? null;
}

export function writeState(db: Db, key: string, value: string | null, now: Date): void {
  const ts = now.toISOString();
  db.insert(trackingState)
    .values({ id: key, createdAt: ts, updatedAt: ts, value })
    .onConflictDoUpdate({ target: trackingState.id, set: { value, updatedAt: ts } })
    .run();
}

export function deleteState(db: Db, key: string): void {
  db.delete(trackingState).where(eq(trackingState.id, key)).run();
}

export const HEARTBEAT = 'heartbeat';
export const SUSPEND = 'suspend';
/** first launch of this database (no check-in is raised for slots before it) */
export const FIRST_SEEN = 'first_seen';
const REMINDER = 'reminder:';

export function firedReminderKeys(db: Db): Set<string> {
  return new Set(
    db
      .select({ id: trackingState.id })
      .from(trackingState)
      .where(like(trackingState.id, `${REMINDER}%`))
      .all()
      .map((r) => r.id.slice(REMINDER.length)),
  );
}

export function markReminderFired(db: Db, key: string, now: Date): void {
  writeState(db, REMINDER + key, now.toISOString(), now);
}

/** Forget fired reminders older than two days. */
export function pruneReminders(db: Db, now: Date): void {
  const cutoff = new Date(now.getTime() - 2 * 86_400_000).toISOString();
  db.delete(trackingState)
    .where(and(like(trackingState.id, `${REMINDER}%`), lt(trackingState.updatedAt, cutoff)))
    .run();
}
