/**
 * Tracker → goal wiring (DECISIONS §20).
 *
 * Indicator feeds: a job row counts one "application" when created, one "interview" the first time it
 * reaches stage interview (or offer); a lead counts one "enrolment" the first time its status becomes
 * enrolled. Each count is a `log_goal_progress` (+1) run nested in the tracker command, so one ⌘Z reverts
 * the row change and its progress together. Targets are found automatically among ACTIVE goals:
 *   - indicators whose name means the metric ("Applications", "Interviews", "Enrolments"), and
 *   - numeric goals whose unit means it ("applications", "interviews", "students"/"enrolments").
 * A job row's explicit `goalIndicatorId` replaces the indicator match for applications.
 * `evidence_ref` = the tracker row id, which also de-duplicates (a row never counts twice per target).
 *
 * Follow-ups: `follow_up_at` creates or moves one open follow-up task (due at that time); clearing it, or
 * closing the row (rejected / withdrawn / lost / enrolled), drops the open follow-up task.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Ctx } from '../bus/types';
import { goalIndicators, goalProgress, goals, projects, tasks } from '../db/schema';
import { localDateOf, parseWallTime, zonedToUtc } from '../logic';
import { getPreference } from '../preferences/read';
import { timezoneOf } from '../goals/summary';

export type TrackerMetric = 'applications' | 'interviews' | 'enrolments';

const INDICATOR_NAME: Record<TrackerMetric, RegExp> = {
  applications: /^(job\s+)?applications?(\s+(sent|submitted))?$/i,
  interviews: /^interviews?(\s+(attended|booked|scheduled|done))?$/i,
  enrolments: /^(paid\s+)?(enrol?l?ments?|students?\s+enrol?led)$/i,
};
const GOAL_UNIT: Record<TrackerMetric, RegExp> = {
  applications: /^(job\s+)?applications?$/i,
  interviews: /^interviews?$/i,
  enrolments: /^(students?|enrol?l?ments?)$/i,
};

export interface FeedTarget {
  goalId: string;
  indicatorId: string | null;
}

export function feedTargets(
  ctx: Pick<Ctx, 'db'>,
  metric: TrackerMetric,
  explicitIndicatorId?: string | null,
): FeedTarget[] {
  const active = ctx.db
    .select()
    .from(goals)
    .where(and(isNull(goals.deletedAt), eq(goals.status, 'active')))
    .all();
  const activeIds = new Set(active.map((g) => g.id));
  const out: FeedTarget[] = [];
  if (explicitIndicatorId) {
    const ind = ctx.db.select().from(goalIndicators).where(eq(goalIndicators.id, explicitIndicatorId)).get();
    if (ind && !ind.deletedAt && activeIds.has(ind.goalId))
      out.push({ goalId: ind.goalId, indicatorId: ind.id });
  } else {
    const inds = ctx.db.select().from(goalIndicators).where(isNull(goalIndicators.deletedAt)).all();
    for (const i of inds) {
      if (activeIds.has(i.goalId) && INDICATOR_NAME[metric].test(i.name.trim()))
        out.push({ goalId: i.goalId, indicatorId: i.id });
    }
  }
  for (const g of active) {
    if (g.kind === 'numeric' && g.unit && GOAL_UNIT[metric].test(g.unit.trim()))
      out.push({ goalId: g.id, indicatorId: null });
  }
  return out;
}

/** Log +1 for `metric` to every target that has no live progress from this row yet. */
export function feedMetric(
  ctx: Ctx,
  metric: TrackerMetric,
  evidenceRef: string,
  note: string,
  opts: { date?: string | null; explicitIndicatorId?: string | null } = {},
): number {
  if (!getPreference(ctx.db, 'trackers.auto_log')) return 0;
  const date = opts.date ?? localDateOf(ctx.nowIso, timezoneOf(ctx.db));
  let logged = 0;
  for (const t of feedTargets(ctx, metric, opts.explicitIndicatorId)) {
    const exists = ctx.db
      .select({ id: goalProgress.id })
      .from(goalProgress)
      .where(
        and(
          isNull(goalProgress.deletedAt),
          eq(goalProgress.goalId, t.goalId),
          eq(goalProgress.evidenceRef, evidenceRef),
          t.indicatorId ? eq(goalProgress.indicatorId, t.indicatorId) : isNull(goalProgress.indicatorId),
        ),
      )
      .get();
    if (exists) continue;
    ctx.run('log_goal_progress', {
      goalId: t.goalId,
      indicatorId: t.indicatorId,
      valueDelta: 1,
      date,
      note,
      evidenceRef,
    });
    logged++;
  }
  return logged;
}

/** Remove the progress a tracker row logged (used when the row is deleted). */
export function unfeedRow(ctx: Ctx, evidenceRef: string): number {
  const rows = ctx.db
    .select({ id: goalProgress.id })
    .from(goalProgress)
    .where(and(isNull(goalProgress.deletedAt), eq(goalProgress.evidenceRef, evidenceRef)))
    .all();
  for (const r of rows) ctx.run('delete_goal_progress', { id: r.id });
  return rows.length;
}

/** `YYYY-MM-DD` → that local date at `trackers.follow_up_time` (UTC ISO); ISO date-times pass through. */
export function resolveFollowUpAt(ctx: Pick<Ctx, 'db'>, value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const time = getPreference(ctx.db, 'trackers.follow_up_time') || '10:00';
    return zonedToUtc(value, parseWallTime(time), timezoneOf(ctx.db), true)!;
  }
  return new Date(value).toISOString();
}

export function projectIdByName(ctx: Pick<Ctx, 'db'>, name: string, area?: 'career'): string | null {
  const byName = ctx.db
    .select({ id: projects.id })
    .from(projects)
    .where(and(isNull(projects.deletedAt), sql`lower(${projects.name}) = lower(${name})`))
    .get();
  if (byName) return byName.id;
  if (area) {
    const byArea = ctx.db
      .select({ id: projects.id })
      .from(projects)
      .where(and(isNull(projects.deletedAt), eq(projects.area, area), eq(projects.archived, false)))
      .orderBy(projects.createdAt)
      .get();
    if (byArea) return byArea.id;
  }
  return null;
}

/**
 * The project lead follow-ups belong to: "Side project" by name, else the project created with the side-project
 * palette colour (a renamed starter project keeps its slot, see ui/lib/projectRefs.ts), else none.
 */
export function leadsProjectId(ctx: Pick<Ctx, 'db'>): string | null {
  return (
    projectIdByName(ctx, 'Side project') ??
    ctx.db
      .select({ id: projects.id })
      .from(projects)
      .where(and(isNull(projects.deletedAt), sql`lower(${projects.color}) = '#4fb3a9'`))
      .orderBy(projects.createdAt)
      .get()?.id ??
    null
  );
}

const OPEN = new Set(['inbox', 'todo', 'doing', 'parked']);

/**
 * Create, move or drop the row's follow-up task. Returns the task id to store on the row
 * (unchanged when nothing needs to change).
 */
export function syncFollowUp(
  ctx: Ctx,
  args: {
    currentTaskId: string | null;
    followUpAt: string | null;
    closed: boolean;
    title: string;
    projectId: string | null;
  },
): string | null {
  const current = args.currentTaskId
    ? ctx.db.select().from(tasks).where(eq(tasks.id, args.currentTaskId)).get()
    : undefined;
  const live = current && !current.deletedAt ? current : undefined;
  const open = live && OPEN.has(live.status) ? live : undefined;

  if (args.followUpAt && !args.closed) {
    if (open) {
      ctx.run('update_task', { id: open.id, dueAt: args.followUpAt, title: args.title });
      return open.id;
    }
    // Completed/dropped follow-up and a new date: start a fresh follow-up task.
    if (live && live.dueAt === args.followUpAt) return live.id;
    const created = ctx.run('create_task', {
      title: args.title,
      projectId: args.projectId,
      dueAt: args.followUpAt,
      estimateMin: 15,
      priority: 2,
    });
    return created.id;
  }
  if (open) ctx.run('drop_task', { id: open.id });
  return args.currentTaskId;
}
