import { and, asc, eq, lte } from 'drizzle-orm';
import type { Db } from '../db/client';
import { jobs, type Job } from '../db/schema';
import { newId, toIso } from '../db/ids';

/**
 * Insert a queued job. Prefer `ctx.enqueueJob()` inside commands so it shares the transaction.
 * `jobs` is an infrastructure table: not change-logged, not undoable.
 */
export function enqueueJob(
  db: Db,
  opts: { type: string; payload: unknown; runAfter?: Date | undefined; now?: Date | undefined },
): string {
  const now = opts.now ?? new Date();
  const ts = toIso(now);
  const id = newId(now.getTime());
  db.insert(jobs)
    .values({
      id,
      createdAt: ts,
      updatedAt: ts,
      type: opts.type,
      payload: opts.payload ?? null,
      status: 'queued',
      attempts: 0,
      runAfter: toIso(opts.runAfter ?? now),
    })
    .run();
  return id;
}

export function nextDueJob(db: Db, now: Date): Job | undefined {
  return db
    .select()
    .from(jobs)
    .where(and(eq(jobs.status, 'queued'), lte(jobs.runAfter, toIso(now))))
    .orderBy(asc(jobs.runAfter), asc(jobs.id))
    .limit(1)
    .get();
}

export function getJob(db: Db, id: string): Job | undefined {
  return db.select().from(jobs).where(eq(jobs.id, id)).get();
}
