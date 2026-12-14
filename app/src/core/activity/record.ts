import { insertInterval, type ActivityInterval, type TrimLog } from '../logic';
import type { Ctx } from '../bus/types';
import { CommandError } from '../bus/types';
import { activityIntervals } from '../db/schema';
import { newId } from '../db/ids';
import { fromLogicInterval, intervalsOverlapping, toLogicInterval } from './rows';

export type NewInterval = Omit<ActivityInterval, 'id'> & { id?: string };

export interface RecordedInterval {
  /** ids of the rows written for the new interval (an `unknown` insert may become 0..n pieces) */
  ids: string[];
  trims: TrimLog[];
}

/**
 * Inserts one activity interval inside the running command, enforcing the SPEC §3 invariant with
 * `insertInterval` from the logic library: newer timer/confirmed evidence trims, splits or removes
 * overlapping older rows (soft delete for removals). Every write goes through the recorder, so the
 * trims land in change_log in the same batch as the new interval (one ⌘Z reverts everything).
 */
export function recordInterval(ctx: Ctx, input: NewInterval): RecordedInterval {
  const incoming: ActivityInterval = { ...input, id: input.id ?? newId(ctx.now.getTime()) };
  if (!(Date.parse(incoming.end_at) > Date.parse(incoming.start_at)))
    throw new CommandError('validation_error', 'endAt must be after startAt', 'endAt');
  const existing = intervalsOverlapping(ctx.db, incoming.start_at, incoming.end_at).map(toLogicInterval);
  const res = insertInterval(existing, incoming, { makeId: () => newId(ctx.now.getTime()) });
  const ids: string[] = [];
  for (const w of res.writes) {
    if (w.op === 'insert') {
      ctx.insert(activityIntervals, fromLogicInterval(w.interval));
      // split remainders of older rows are not part of the new interval
      if (!res.trims.some((t) => t.created_ids.includes(w.interval.id))) ids.push(w.interval.id);
    } else if (w.op === 'update') {
      ctx.update(activityIntervals, w.id, { startAt: w.after.start_at, endAt: w.after.end_at });
    } else {
      ctx.softDelete(activityIntervals, w.id);
    }
  }
  if (res.trims.length) ctx.emit('activity:trimmed', { count: res.trims.length, byIntervalId: incoming.id });
  return { ids, trims: res.trims };
}

declare module '@shared/events' {
  interface AniEvents {
    /** recorded evidence trimmed / split / removed older intervals (logged in change_log, same batch) */
    'activity:trimmed': { count: number; byIntervalId: string };
  }
}
