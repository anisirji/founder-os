/**
 * Goal summaries for the Goals page and the AI/MCP layers (SPEC §12.5, §9 "Goal effort" / "Goal result").
 * Read-only: every number comes from `@core/logic` (goalEffort, goalResult) over live rows.
 */
import { and, desc, gt, inArray, isNull, lt } from 'drizzle-orm';
import type { Db } from '../db/client';
import {
  activityIntervals,
  goalIndicators,
  goalProgress,
  goals,
  tasks,
  type Goal,
  type GOAL_STATUSES,
  type Task,
} from '../db/schema';
import { goalEffort, goalResult, localDateOf, localWeekRange, type Range } from '../logic';
import { getPreference } from '../preferences/read';
import { toLogicGoal, toLogicIndicator, toLogicInterval, toLogicProgress, toLogicTask } from './rows';

export type GoalStatus = (typeof GOAL_STATUSES)[number];

export const OPEN_TASK_STATUSES = ['inbox', 'todo', 'doing'] as const;

export interface GoalSummary {
  id: string;
  title: string;
  projectId: string | null;
  kind: Goal['kind'];
  status: GoalStatus;
  outcomeDefinition: string | null;
  unit: string | null;
  deadline: string | null;
  currentValue: number;
  targetValue: number | null;
  /** numeric: current ÷ target; null without a target or for binary goals */
  ratio: number | null;
  done: boolean;
  weeklyCommitMinutes: number;
  /** recorded work minutes linked to the goal this local week (§9 Goal effort) */
  effortMinutes: number;
  indicators: { id: string; name: string; weeklyTarget: number; thisWeek: number }[];
  openTasks: {
    id: string;
    title: string;
    estimateMin: number | null;
    status: Task['status'];
    dueAt: string | null;
  }[];
  weekStart: string;
  weekEnd: string;
}

export function timezoneOf(db: Db): string {
  return getPreference(db, 'work.timezone') || 'Asia/Kolkata';
}

function intervalsIn(db: Db, range: Range) {
  return db
    .select()
    .from(activityIntervals)
    .where(
      and(
        isNull(activityIntervals.deletedAt),
        lt(activityIntervals.startAt, range.end_at),
        gt(activityIntervals.endAt, range.start_at),
      ),
    )
    .all()
    .map(toLogicInterval);
}

function liveTasks(db: Db) {
  return db.select().from(tasks).where(isNull(tasks.deletedAt)).all();
}

/** Summaries for the given goals (default: every live goal), effort and indicators for the week of `nowIso`. */
export function goalSummaries(
  db: Db,
  nowIso: string,
  filter: { ids?: string[]; statuses?: readonly GoalStatus[]; projectId?: string } = {},
): GoalSummary[] {
  const tz = timezoneOf(db);
  const week = localWeekRange(nowIso, tz, 1);
  let rows = db.select().from(goals).where(isNull(goals.deletedAt)).orderBy(goals.createdAt, goals.id).all();
  if (filter.ids) rows = rows.filter((g) => filter.ids!.includes(g.id));
  if (filter.statuses) rows = rows.filter((g) => filter.statuses!.includes(g.status));
  if (filter.projectId) rows = rows.filter((g) => g.projectId === filter.projectId);
  if (rows.length === 0) return [];
  const ids = rows.map((g) => g.id);

  const inds = db
    .select()
    .from(goalIndicators)
    .where(and(isNull(goalIndicators.deletedAt), inArray(goalIndicators.goalId, ids)))
    .orderBy(goalIndicators.createdAt, goalIndicators.id)
    .all();
  const progress = db
    .select()
    .from(goalProgress)
    .where(and(isNull(goalProgress.deletedAt), inArray(goalProgress.goalId, ids)))
    .all()
    .map(toLogicProgress);
  const allTasks = liveTasks(db);
  const logicTasks = allTasks.map(toLogicTask);
  const intervals = intervalsIn(db, week);

  return rows.map((g) => {
    const lg = toLogicGoal(g);
    const myInds = inds.filter((i) => i.goalId === g.id);
    const result = goalResult(lg, progress, myInds.map(toLogicIndicator), week, tz);
    const effort = goalEffort(lg, week, intervals, logicTasks);
    const open = allTasks
      .filter((t) => t.goalId === g.id && (OPEN_TASK_STATUSES as readonly string[]).includes(t.status))
      .sort((a, b) => a.priority - b.priority || (a.dueAt ?? '~').localeCompare(b.dueAt ?? '~'));
    return {
      id: g.id,
      title: g.title,
      projectId: g.projectId,
      kind: g.kind,
      status: g.status,
      outcomeDefinition: g.outcomeDefinition,
      unit: g.unit,
      deadline: g.deadline,
      currentValue: g.currentValue,
      targetValue: g.targetValue,
      ratio: g.kind === 'numeric' ? result.ratio : null,
      done: g.status === 'done' || result.done,
      weeklyCommitMinutes: g.weeklyCommitMinutes ?? 0,
      effortMinutes: Math.round(effort.minutes),
      indicators: myInds.map((i) => ({
        id: i.id,
        name: i.name,
        weeklyTarget: i.weeklyTarget ?? 0,
        thisWeek: result.indicators.find((r) => r.indicator_id === i.id)?.actual ?? 0,
      })),
      openTasks: open.map((t) => ({
        id: t.id,
        title: t.title,
        estimateMin: t.estimateMin,
        status: t.status,
        dueAt: t.dueAt,
      })),
      weekStart: week.start_at,
      weekEnd: week.end_at,
    };
  });
}

export interface GoalWeekEffort {
  weekStart: string;
  /** local date of the week's Monday */
  weekLabel: string;
  minutes: number;
}

/** Effort per local week for the last `weeks` weeks (oldest first, current week last). */
export function goalWeeklyEffort(db: Db, goal: Goal, nowIso: string, weeks = 6): GoalWeekEffort[] {
  const tz = timezoneOf(db);
  const ranges: Range[] = [];
  let r = localWeekRange(nowIso, tz, 1);
  for (let i = 0; i < weeks; i++) {
    ranges.unshift(r);
    r = localWeekRange(new Date(Date.parse(r.start_at) - 3_600_000).toISOString(), tz, 1);
  }
  const all: Range = { start_at: ranges[0]!.start_at, end_at: ranges[ranges.length - 1]!.end_at };
  const intervals = intervalsIn(db, all);
  const logicTasks = liveTasks(db).map(toLogicTask);
  const lg = toLogicGoal(goal);
  return ranges.map((w) => ({
    weekStart: w.start_at,
    weekLabel: localDateOf(w.start_at, tz),
    minutes: Math.round(goalEffort(lg, w, intervals, logicTasks).minutes),
  }));
}

export interface GoalActivityRow {
  id: string;
  startAt: string;
  endAt: string;
  projectId: string | null;
  taskId: string | null;
  label: string | null;
  source: 'timer' | 'confirmed' | 'suggested' | 'unknown';
  minutes: number;
}

/** Recorded intervals that counted toward the goal in the last `weeks` weeks, newest first. */
export function goalActivity(db: Db, goal: Goal, nowIso: string, limit = 12, weeks = 6): GoalActivityRow[] {
  const tz = timezoneOf(db);
  const end = localWeekRange(nowIso, tz, 1).end_at;
  const start = new Date(Date.parse(end) - weeks * 7 * 86_400_000).toISOString();
  const range = { start_at: start, end_at: end };
  const intervals = intervalsIn(db, range);
  const logicTasks = liveTasks(db).map(toLogicTask);
  const effort = goalEffort(toLogicGoal(goal), range, intervals, logicTasks);
  const ids = new Set(effort.evidence.interval_ids);
  if (ids.size === 0) return [];
  return db
    .select()
    .from(activityIntervals)
    .where(and(isNull(activityIntervals.deletedAt), inArray(activityIntervals.id, [...ids])))
    .orderBy(desc(activityIntervals.startAt))
    .limit(limit)
    .all()
    .map((i) => ({
      id: i.id,
      startAt: i.startAt,
      endAt: i.endAt,
      projectId: i.projectId,
      taskId: i.taskId,
      label: i.label,
      source: i.source,
      minutes: Math.round((Date.parse(i.endAt) - Date.parse(i.startAt)) / 60_000),
    }));
}
