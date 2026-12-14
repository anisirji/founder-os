/**
 * Plan domain helpers shared by the plan / templates commands (main process only).
 *
 * - Row mapping between Drizzle rows (camelCase) and `@core/logic` PlanBlock (snake_case).
 * - Loading the *current* plan (not soft-deleted, not superseded) for a time window.
 * - Lock policy: fixed / protected blocks are never changed by ai, mcp or import (SPEC §3, §6.4);
 *   the user may change them after an explicit confirmation (ACCEPTANCE S3-27); system (calendar sync)
 *   may update the meetings it owns.
 */
import { and, eq, gt, inArray, isNull, lt } from 'drizzle-orm';
import type { Actor } from '@shared/result';
import type { Db } from '../db/client';
import { planBlocks, projects, type PlanBlock as BlockRow } from '../db/schema';
import { localDateOf, localTimeOf, type PlanBlock as LogicBlock, type WorkingHours } from '../logic';
import { getPreference } from '../preferences/read';

export type { BlockRow };

export function toLogicBlock(r: BlockRow): LogicBlock {
  return {
    id: r.id,
    task_id: r.taskId,
    title: r.title,
    project_id: r.projectId,
    start_at: r.startAt,
    end_at: r.endAt,
    kind: r.kind,
    protected: r.protected,
    calendar_source: r.calendarSource,
    external_event_id: r.externalEventId,
    revision_id: r.revisionId,
    superseded_by: r.supersededBy,
    deleted_at: r.deletedAt,
  };
}

export const isLockedRow = (r: Pick<BlockRow, 'kind' | 'protected'>) => r.kind === 'fixed' || r.protected;

export function timezoneOf(db: Db): string {
  return getPreference(db, 'work.timezone');
}

/** Current blocks overlapping [from, to) (touching ends excluded). */
export function currentBlocksIn(db: Db, from: string, to: string): BlockRow[] {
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
    .orderBy(planBlocks.startAt, planBlocks.id)
    .all();
}

export function blocksByIds(db: Db, ids: string[]): BlockRow[] {
  if (!ids.length) return [];
  return db.select().from(planBlocks).where(inArray(planBlocks.id, ids)).all();
}

export function projectInfo(db: Db): Map<string, { name: string; area: 'career' | 'business' }> {
  const rows = db
    .select({ id: projects.id, name: projects.name, area: projects.area })
    .from(projects)
    .where(isNull(projects.deletedAt))
    .all();
  return new Map(rows.map((p) => [p.id, { name: p.name, area: p.area }]));
}

export function getBlockRow(db: Db, id: string): BlockRow | undefined {
  return db.select().from(planBlocks).where(eq(planBlocks.id, id)).get();
}

/** Output view of a block row (adds project name and local date/time for AI and UI readability). */
export function blockOut(r: BlockRow, tz: string, names?: Map<string, { name: string }>) {
  return {
    id: r.id,
    title: r.title,
    projectId: r.projectId,
    projectName: r.projectId ? (names?.get(r.projectId)?.name ?? null) : null,
    taskId: r.taskId,
    startAt: r.startAt,
    endAt: r.endAt,
    kind: r.kind,
    protected: r.protected,
    calendarSource: r.calendarSource,
    externalEventId: r.externalEventId,
    publishToGoogle: r.publishToGoogle,
    revisionId: r.revisionId,
    supersededBy: r.supersededBy,
    snoozedUntil: r.snoozedUntil,
    templateId: r.templateId,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    deletedAt: r.deletedAt,
    localDate: localDateOf(r.startAt, tz),
    localStart: localTimeOf(r.startAt, tz),
    localEnd: localTimeOf(r.endAt, tz),
  };
}

export type LockPolicy = 'allow' | 'confirm' | 'deny';

/**
 * Who may change a fixed or protected block:
 * - ai, mcp, import → never (rejected with `locked`);
 * - user → only with `confirmLocked: true` (otherwise `confirmation_required`, so the UI can ask);
 * - system → allowed (e.g. Google sync updating the meetings it owns).
 */
export function lockPolicy(actor: Actor, confirmLocked: boolean | undefined): LockPolicy {
  if (actor === 'system') return 'allow';
  if (actor === 'user') return confirmLocked ? 'allow' : 'confirm';
  return 'deny';
}

/** `work.hours` preference (mon…sun keys) → `@core/logic` WorkingHours (0 = Sunday). */
export function workingHoursOf(db: Db): WorkingHours {
  const h = getPreference(db, 'work.hours');
  const keys = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
  return {
    timezone: timezoneOf(db),
    days: Object.fromEntries(keys.map((k, i) => [i, h[k] ?? null])),
  };
}
