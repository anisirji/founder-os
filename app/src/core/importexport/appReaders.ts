/**
 * `ExportReaders` over the app's Drizzle tables (soft-deleted rows excluded, current blocks only).
 * Range semantics follow the exporter's recommendation: tasks created/due/completed in range or alive during it (created before its end, not completed before its start), blocks by
 * start_at, answered check-ins by period_start, progress by date, inbox items by created_at, goals that existed
 * by the end of the range.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { and, eq, gte, inArray, isNotNull, isNull, lt, or } from 'drizzle-orm';
import type { Db } from '../db/client';
import {
  activityIntervals,
  checkins,
  goalIndicators,
  goalProgress,
  goals,
  inboxItems,
  planBlocks,
  projects,
  tasks,
  type Goal,
  type Task,
} from '../db/schema';
import type { ExportCheckin, ExportGoal, ExportQuery, ExportReaders, ExportTask } from './exporter';

const EXPORT_RESPONSE: Record<string, ExportCheckin['response_kind']> = {
  confirm: 'confirm',
  on_plan: 'confirm',
  done: 'confirm',
  correct: 'correct',
  other: 'correct',
  break: 'break',
  not_working: 'break',
  voice: 'voice',
};

export function exportReadersFromDb(db: Db, attachmentsDir?: string): ExportReaders {
  const indicatorsOf = (goalIds: string[]) =>
    goalIds.length
      ? db
          .select()
          .from(goalIndicators)
          .where(and(isNull(goalIndicators.deletedAt), inArray(goalIndicators.goalId, goalIds)))
          .all()
      : [];
  const mapGoals = (rows: Goal[]): ExportGoal[] => {
    const inds = indicatorsOf(rows.map((g) => g.id));
    return rows.map((g) => ({
      id: g.id,
      title: g.title,
      project_id: g.projectId,
      outcome_definition: g.outcomeDefinition,
      kind: g.kind,
      target_value: g.targetValue,
      current_value: g.currentValue,
      unit: g.unit,
      deadline: g.deadline,
      weekly_commit_minutes: g.weeklyCommitMinutes,
      status: g.status,
      indicators: inds
        .filter((x) => x.goalId === g.id)
        .map((x) => ({ name: x.name, weekly_target: x.weeklyTarget ?? 0 })),
    }));
  };
  const mapTask = (t: Task): ExportTask => ({
    id: t.id,
    title: t.title,
    next_action: t.nextAction,
    done_when: t.doneWhen,
    project_id: t.projectId,
    goal_id: t.goalId,
    estimate_min: t.estimateMin,
    priority: t.priority,
    due_at: t.dueAt,
    // v1.0 has no `parked`; export parked tasks as todo (they stay importable)
    status: t.status === 'parked' ? 'todo' : t.status,
    completed_at: t.completedAt,
  });
  const inRange = (col: Parameters<typeof gte>[0], q: ExportQuery) =>
    q.range ? and(gte(col, q.range.start), lt(col, q.range.end)) : undefined;

  return {
    listProjects: () =>
      db
        .select()
        .from(projects)
        .where(isNull(projects.deletedAt))
        .all()
        .map((p) => ({ id: p.id, name: p.name, area: p.area, color: p.color, archived: p.archived })),
    listGoals(q) {
      // goals are long-lived: a range export carries every goal that existed by the end of the range
      const where = q.range
        ? and(isNull(goals.deletedAt), lt(goals.createdAt, q.range.end))
        : isNull(goals.deletedAt);
      return mapGoals(db.select().from(goals).where(where).all());
    },
    listTasks(q) {
      const where = q.range
        ? and(
            isNull(tasks.deletedAt),
            or(
              inRange(tasks.createdAt, q),
              inRange(tasks.dueAt, q),
              inRange(tasks.completedAt, q),
              // existed and was not finished before the range (a plan export carries its open tasks)
              and(
                lt(tasks.createdAt, q.range.end),
                or(isNull(tasks.completedAt), gte(tasks.completedAt, q.range.start)),
              ),
            ),
          )
        : isNull(tasks.deletedAt);
      return db.select().from(tasks).where(where).all().map(mapTask);
    },
    listBlocks(q) {
      return db
        .select()
        .from(planBlocks)
        .where(
          and(isNull(planBlocks.deletedAt), isNull(planBlocks.supersededBy), inRange(planBlocks.startAt, q)),
        )
        .all()
        .map((b) => ({
          id: b.id,
          title: b.title,
          task_id: b.taskId,
          project_id: b.projectId,
          start_at: b.startAt,
          end_at: b.endAt,
          kind: b.kind,
          protected: b.protected,
        }));
    },
    listCheckins(q) {
      const rows = db
        .select({ c: checkins, i: activityIntervals })
        .from(checkins)
        .innerJoin(activityIntervals, eq(activityIntervals.checkinId, checkins.id))
        .where(
          and(
            isNull(checkins.deletedAt),
            isNull(activityIntervals.deletedAt),
            eq(checkins.status, 'answered'),
            inArray(activityIntervals.source, ['confirmed']),
            inRange(checkins.periodStart, q),
          ),
        )
        .all();
      const names = new Map(
        db
          .select()
          .from(projects)
          .all()
          .map((p) => [p.id, p.name]),
      );
      return rows.map(({ c, i }) => ({
        id: i.id,
        period_start: i.startAt,
        period_end: i.endAt,
        label: i.label ?? (i.projectId ? names.get(i.projectId) : null) ?? (i.isWork ? 'Work' : 'Break'),
        project_id: i.projectId,
        task_id: i.taskId,
        response_kind: EXPORT_RESPONSE[c.responseKind ?? 'confirm'] ?? 'confirm',
        is_work: i.isWork,
        raw_text: c.rawText,
        next_intent: c.nextIntent,
      }));
    },
    listGoalProgress(q) {
      return db
        .select()
        .from(goalProgress)
        .where(
          and(
            isNull(goalProgress.deletedAt),
            isNull(goalProgress.indicatorId),
            q.range
              ? and(gte(goalProgress.date, q.range.from), lt(goalProgress.date, nextDay(q.range.to)))
              : undefined,
          ),
        )
        .all()
        .map((p) => ({
          id: p.id,
          goal_id: p.goalId,
          date: p.date,
          value_delta: p.valueDelta,
          note: p.note,
          evidence_ref: p.evidenceRef,
        }));
    },
    listInboxItems(q) {
      return db
        .select()
        .from(inboxItems)
        .where(
          and(
            isNull(inboxItems.deletedAt),
            or(
              isNotNull(inboxItems.rawText),
              isNotNull(inboxItems.transcript),
              isNotNull(inboxItems.attachmentPath),
            ),
            inRange(inboxItems.createdAt, q),
          ),
        )
        .all()
        .map((i) => ({
          id: i.id,
          raw_text: i.rawText,
          transcript: i.transcript,
          attachment_path: i.attachmentPath,
          media_type: i.mime,
          created_at: i.createdAt,
        }));
    },
    getTasksByIds: (ids) =>
      ids.length ? db.select().from(tasks).where(inArray(tasks.id, ids)).all().map(mapTask) : [],
    getGoalsByIds: (ids) =>
      ids.length ? mapGoals(db.select().from(goals).where(inArray(goals.id, ids)).all()) : [],
    readAttachment(path) {
      if (!attachmentsDir) return undefined;
      const abs = join(attachmentsDir, path);
      return existsSync(abs) ? new Uint8Array(readFileSync(abs)) : undefined;
    },
  };
}

function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
