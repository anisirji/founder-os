import { and, gt, isNull, lt } from 'drizzle-orm';
import { z } from 'zod';
import type {
  ActivityInterval,
  Checkin,
  CheckinSettings,
  PlanBlock,
  Session,
  WorkingHours,
  Weekday,
} from '../logic';
import type { Db } from '../db/client';
import { activityIntervals, type checkins, planBlocks, type sessions } from '../db/schema';
import { getPreference } from '../preferences/read';

/**
 * Mappers between Drizzle rows (camelCase) and the pure logic library's SPEC-shaped rows (snake_case),
 * plus the few shared reads the tracking domain needs. Read-only helpers; writes go through commands.
 */

type IntervalRow = typeof activityIntervals.$inferSelect;
type BlockRow = typeof planBlocks.$inferSelect;
type CheckinRow = typeof checkins.$inferSelect;
type SessionRow = typeof sessions.$inferSelect;

/** Normalised UTC instant (`…T09:00:00.000Z`). Accepts any ISO-8601 with offset. */
export const isoInstant = () => z.iso.datetime({ offset: true }).transform((s) => new Date(s).toISOString());

export function toLogicInterval(r: IntervalRow): ActivityInterval {
  return {
    id: r.id,
    start_at: r.startAt,
    end_at: r.endAt,
    project_id: r.projectId,
    task_id: r.taskId,
    label: r.label,
    source: r.source,
    is_work: r.isWork,
    checkin_id: r.checkinId,
    session_id: r.sessionId,
    deleted_at: r.deletedAt,
  };
}

export function fromLogicInterval(i: ActivityInterval) {
  return {
    id: i.id,
    startAt: i.start_at,
    endAt: i.end_at,
    projectId: i.project_id,
    taskId: i.task_id ?? null,
    label: i.label ?? null,
    source: i.source,
    isWork: i.is_work,
    checkinId: i.checkin_id ?? null,
    sessionId: i.session_id ?? null,
  };
}

export function toLogicBlock(r: BlockRow): PlanBlock {
  return {
    id: r.id,
    task_id: r.taskId,
    title: r.title,
    project_id: r.projectId,
    start_at: r.startAt,
    end_at: r.endAt,
    kind: r.kind,
    // Google meetings count as protected (logic README resolution 21)
    protected: r.protected || r.calendarSource === 'google',
    calendar_source: r.calendarSource,
    external_event_id: r.externalEventId,
    revision_id: r.revisionId,
    superseded_by: r.supersededBy,
    deleted_at: r.deletedAt,
  };
}

export function toLogicCheckin(r: CheckinRow): Checkin {
  return {
    id: r.id,
    due_at: r.dueAt,
    period_start: r.periodStart,
    period_end: r.periodEnd,
    status: r.status,
    response_kind: r.responseKind as Checkin['response_kind'],
    raw_text: r.rawText,
    next_intent: r.nextIntent,
    answered_at: r.answeredAt,
    deleted_at: r.deletedAt,
  };
}

export function toLogicSession(r: SessionRow): Session {
  return {
    id: r.id,
    task_id: r.taskId,
    project_id: r.projectId,
    started_at: r.startedAt,
    ended_at: r.endedAt,
    paused_ms: r.pausedMs,
    state: r.state,
    deleted_at: r.deletedAt,
  };
}

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

/** `work.hours` + `work.timezone` preferences → logic WorkingHours. */
export function workingHoursFromPrefs(db: Db): WorkingHours {
  const hours = getPreference(db, 'work.hours');
  const days: WorkingHours['days'] = {};
  DAY_KEYS.forEach((k, i) => {
    days[i as Weekday] = hours[k] ?? null;
  });
  return { timezone: getPreference(db, 'work.timezone'), days };
}

export function checkinSettingsFromPrefs(db: Db): CheckinSettings {
  return {
    workingHours: workingHoursFromPrefs(db),
    cadenceMinutes: getPreference(db, 'checkin.cadence_minutes'),
  };
}

/** Live intervals overlapping [from, to). */
export function intervalsOverlapping(db: Db, from: string, to: string): IntervalRow[] {
  return db
    .select()
    .from(activityIntervals)
    .where(
      and(
        isNull(activityIntervals.deletedAt),
        lt(activityIntervals.startAt, to),
        gt(activityIntervals.endAt, from),
      ),
    )
    .all();
}

/** Current (not superseded, not deleted) blocks overlapping [from, to). */
export function blocksOverlapping(db: Db, from: string, to: string): BlockRow[] {
  return db
    .select()
    .from(planBlocks)
    .where(
      and(
        isNull(planBlocks.deletedAt),
        isNull(planBlocks.supersededBy),
        lt(planBlocks.startAt, to),
        gt(planBlocks.endAt, from),
      ),
    )
    .all();
}
