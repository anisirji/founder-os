/**
 * Loads DB rows for the reports layer and maps them to the snake_case shapes `@core/logic` expects.
 * Pure reads: never writes, so every report command stays `mutates: false` and deterministic (S4-12).
 */
import { and, gt, isNull, lt } from 'drizzle-orm';
import type * as L from '../logic';
import type { Db } from '../db/client';
import {
  activityIntervals,
  checkins,
  goalIndicators,
  goalProgress,
  goals,
  planBlocks,
  projects,
  sessions,
  tasks,
} from '../db/schema';

export interface ReportData {
  projects: L.Project[];
  blocks: L.PlanBlock[];
  intervals: L.ActivityInterval[];
  checkins: L.Checkin[];
  tasks: L.Task[];
  goals: L.Goal[];
  indicators: L.GoalIndicator[];
  progress: L.GoalProgress[];
  sessions: L.Session[];
}

export interface LoadOptions {
  /** Also load sessions + all tasks (estimate accuracy). Default true. */
  history?: boolean;
}

/** Everything a report over `range` needs. Rows overlapping the range only (plus all goals/tasks). */
export function loadReportData(db: Db, range: L.Range, opts: LoadOptions = {}): ReportData {
  const { start_at: start, end_at: end } = range;
  const projectRows = db.select().from(projects).where(isNull(projects.deletedAt)).all();
  const blockRows = db
    .select()
    .from(planBlocks)
    .where(and(isNull(planBlocks.deletedAt), lt(planBlocks.startAt, end), gt(planBlocks.endAt, start)))
    .all();
  const intervalRows = db
    .select()
    .from(activityIntervals)
    .where(
      and(
        isNull(activityIntervals.deletedAt),
        lt(activityIntervals.startAt, end),
        gt(activityIntervals.endAt, start),
      ),
    )
    .all();
  const checkinRows = db
    .select()
    .from(checkins)
    .where(and(isNull(checkins.deletedAt), lt(checkins.periodStart, end), gt(checkins.periodEnd, start)))
    .all();
  const taskRows = db.select().from(tasks).where(isNull(tasks.deletedAt)).all();
  const goalRows = db.select().from(goals).where(isNull(goals.deletedAt)).all();
  const indicatorRows = db.select().from(goalIndicators).where(isNull(goalIndicators.deletedAt)).all();
  const progressRows = db.select().from(goalProgress).where(isNull(goalProgress.deletedAt)).all();
  const sessionRows =
    opts.history === false ? [] : db.select().from(sessions).where(isNull(sessions.deletedAt)).all();

  return {
    projects: projectRows.map((p) => ({
      id: p.id,
      name: p.name,
      area: p.area,
      color: p.color,
      archived: p.archived,
    })),
    blocks: blockRows.map((b) => ({
      id: b.id,
      task_id: b.taskId,
      title: b.title,
      project_id: b.projectId,
      start_at: b.startAt,
      end_at: b.endAt,
      kind: b.kind,
      protected: b.protected,
      calendar_source: b.calendarSource,
      external_event_id: b.externalEventId,
      revision_id: b.revisionId,
      superseded_by: b.supersededBy,
    })),
    intervals: intervalRows.map((i) => ({
      id: i.id,
      start_at: i.startAt,
      end_at: i.endAt,
      project_id: i.projectId,
      task_id: i.taskId,
      label: i.label,
      source: i.source,
      is_work: i.isWork,
      checkin_id: i.checkinId,
      session_id: i.sessionId,
    })),
    checkins: checkinRows.map((c) => ({
      id: c.id,
      due_at: c.dueAt,
      period_start: c.periodStart,
      period_end: c.periodEnd,
      status: c.status,
      // logic only reads raw_text/status; the richer DECISIONS §17 kinds are passed through untyped
      response_kind: c.responseKind as L.CheckinResponseKind | null,
      raw_text: c.rawText ?? c.doingText,
      next_intent: c.nextIntent,
      answered_at: c.answeredAt,
    })),
    tasks: taskRows.map((t) => ({
      id: t.id,
      title: t.title,
      project_id: t.projectId,
      goal_id: t.goalId,
      estimate_min: t.estimateMin,
      priority: t.priority,
      due_at: t.dueAt,
      // 'parked' is an app status the logic types predate; it is never "done", so map it to todo
      status: (t.status === 'parked' ? 'todo' : t.status) as L.TaskStatus,
      created_at: t.createdAt,
      completed_at: t.completedAt,
      blocked: t.blocked,
    })),
    goals: goalRows.map((g) => ({
      id: g.id,
      title: g.title,
      project_id: g.projectId,
      kind: g.kind,
      target_value: g.targetValue,
      current_value: g.currentValue,
      unit: g.unit,
      deadline: g.deadline,
      weekly_commit_minutes: g.weeklyCommitMinutes,
      status: g.status,
    })),
    indicators: indicatorRows.map((x) => ({
      id: x.id,
      goal_id: x.goalId,
      name: x.name,
      weekly_target: x.weeklyTarget ?? 0,
    })),
    progress: progressRows.map((p) => ({
      id: p.id,
      goal_id: p.goalId,
      date: p.date,
      value_delta: p.valueDelta,
      note: p.note,
      evidence_ref: p.evidenceRef,
      indicator_id: p.indicatorId,
    })),
    sessions: sessionRows.map((s) => ({
      id: s.id,
      task_id: s.taskId,
      project_id: s.projectId,
      started_at: s.startedAt,
      ended_at: s.endedAt,
      paused_ms: s.pausedMs,
      state: s.state,
    })),
  };
}
