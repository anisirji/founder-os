/**
 * Next-action suggestion (SPEC §13):
 *
 *   score = 4·deadline_urgency + 3·goal_weight + 2·fits_free_time + 1·age_days_norm − 2·blocked
 *
 * Every term is normalised to [0, 1], so score ∈ [−2, 10]. Definitions:
 *
 * deadline_urgency
 *   No due_at → 0. Overdue (due_at <= now) → 1.
 *   Otherwise linear over a horizon (default 7 days): 1 − hours_until_due / (horizon_days·24),
 *   clamped to [0, 1]. Due in 24 h with a 7-day horizon ≈ 0.857; due in ≥ 7 days → 0.
 *
 * goal_weight
 *   Task not linked to an ACTIVE goal → 0.
 *   Linked to an active goal → 0.5 + 0.5·effort_gap, where
 *     effort_gap = clamp(1 − effort_minutes_this_week / weekly_commit_minutes, 0, 1)
 *   when the goal has a weekly commit and effort is supplied; otherwise effort_gap = 0.5
 *   (→ goal_weight 0.75). So tasks for goals that are behind on their weekly commitment rank
 *   higher, and a goal that already met its commit still counts 0.5.
 *
 * fits_free_time
 *   `freeMinutes` = length of the free slot the user could start now (caller computes it,
 *   e.g. from schedule.freeSlots). No estimate → 0.5 (unknown). freeMinutes unknown → 0.5.
 *   estimate <= freeMinutes → 1, otherwise 0 (a task that does not fit can still be started,
 *   it just loses this bonus).
 *
 * age_days_norm
 *   min(1, days since created_at / ageCapDays) with ageCapDays default 14.
 *
 * blocked
 *   1 when task.blocked is true, else 0.
 *
 * Eligible tasks: status `todo` or `doing` (plus `inbox` when includeInbox), not deleted.
 * Ties break by priority (1 first; missing = 4), then earlier due_at, then older created_at,
 * then id — so ranking is fully deterministic. Priority is NOT part of the score because the
 * spec formula does not include it.
 */
import type { Goal, Id, IsoUtc, Task } from './types';
import { DAY_MS, HOUR_MS, isActive, toMs } from './time';

export interface NextActionContext {
  now: IsoUtc;
  goals?: readonly Goal[];
  /** Recorded minutes this week per goal id (e.g. from metrics.goalEffort). */
  goalEffortMinutes?: Readonly<Record<Id, number>>;
  /** Length in minutes of the free slot available now. */
  freeMinutes?: number | null;
  horizonDays?: number;
  ageCapDays?: number;
  includeInbox?: boolean;
}

export interface ScoreTerms {
  deadline_urgency: number;
  goal_weight: number;
  fits_free_time: number;
  age_days_norm: number;
  blocked: number;
}

export interface ScoredTask {
  task_id: Id;
  task: Task;
  score: number;
  terms: ScoreTerms;
}

export const SCORE_WEIGHTS = {
  deadline_urgency: 4,
  goal_weight: 3,
  fits_free_time: 2,
  age_days_norm: 1,
  blocked: -2,
} as const;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export function scoreTerms(task: Task, ctx: NextActionContext): ScoreTerms {
  const now = toMs(ctx.now);
  const horizonH = (ctx.horizonDays ?? 7) * 24;

  let deadline = 0;
  if (task.due_at) {
    const hours = (toMs(task.due_at) - now) / HOUR_MS;
    deadline = hours <= 0 ? 1 : clamp01(1 - hours / horizonH);
  }

  let goal = 0;
  const g = task.goal_id ? ctx.goals?.find((x) => x.id === task.goal_id && isActive(x)) : undefined;
  if (g && g.status === 'active') {
    let gap = 0.5;
    const effort = ctx.goalEffortMinutes?.[g.id];
    if (g.weekly_commit_minutes && g.weekly_commit_minutes > 0 && effort !== undefined) {
      gap = clamp01(1 - effort / g.weekly_commit_minutes);
    }
    goal = 0.5 + 0.5 * gap;
  }

  let fits = 0.5;
  if (task.estimate_min && task.estimate_min > 0 && ctx.freeMinutes != null) {
    fits = task.estimate_min <= ctx.freeMinutes ? 1 : 0;
  }

  const ageDays = Math.max(0, (now - toMs(task.created_at)) / DAY_MS);
  const age = clamp01(ageDays / (ctx.ageCapDays ?? 14));

  return {
    deadline_urgency: deadline,
    goal_weight: goal,
    fits_free_time: fits,
    age_days_norm: age,
    blocked: task.blocked ? 1 : 0,
  };
}

export function scoreFromTerms(t: ScoreTerms): number {
  return (
    SCORE_WEIGHTS.deadline_urgency * t.deadline_urgency +
    SCORE_WEIGHTS.goal_weight * t.goal_weight +
    SCORE_WEIGHTS.fits_free_time * t.fits_free_time +
    SCORE_WEIGHTS.age_days_norm * t.age_days_norm +
    SCORE_WEIGHTS.blocked * t.blocked
  );
}

export function scoreTask(task: Task, ctx: NextActionContext): ScoredTask {
  const terms = scoreTerms(task, ctx);
  return { task_id: task.id, task, terms, score: Math.round(scoreFromTerms(terms) * 1e6) / 1e6 };
}

/** Rank eligible tasks, best first. */
export function rankTasks(tasks: readonly Task[], ctx: NextActionContext): ScoredTask[] {
  const eligible = tasks.filter(
    (t) =>
      isActive(t) &&
      (t.status === 'todo' || t.status === 'doing' || (ctx.includeInbox && t.status === 'inbox')),
  );
  return eligible
    .map((t) => scoreTask(t, ctx))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const pa = a.task.priority ?? 4;
      const pb = b.task.priority ?? 4;
      if (pa !== pb) return pa - pb;
      const da = a.task.due_at ? toMs(a.task.due_at) : Infinity;
      const db = b.task.due_at ? toMs(b.task.due_at) : Infinity;
      if (da !== db) return da - db;
      const ca = toMs(a.task.created_at);
      const cb = toMs(b.task.created_at);
      if (ca !== cb) return ca - cb;
      return a.task_id.localeCompare(b.task_id);
    });
}

/** The single best next action, or null when nothing is eligible. */
export function suggestNextAction(tasks: readonly Task[], ctx: NextActionContext): ScoredTask | null {
  return rankTasks(tasks, ctx)[0] ?? null;
}
