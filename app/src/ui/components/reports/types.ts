/**
 * Data shapes the report components expect.
 *
 * They mirror the deterministic metric outputs of SPEC §9 (snake_case fields, `_minutes` suffix, the
 * same style as @ani-os/logic outputs such as `CheckinPrefill`). Components never compute metrics:
 * the reports service computes, the components only display.
 *
 * Conventions
 * - Minutes are plain numbers (integers preferred).
 * - Ratios are 0..1 fractions, or `null` when the denominator is 0 ("no data", rendered as "—").
 * - `LocalDate` is "yyyy-MM-dd" in the user's timezone.
 * - Evidence is a list of ids pointing at real rows, so every number can be traced.
 */

export type Id = string;
export type LocalDate = string;
/** 0..1, or null when there is nothing to divide by. */
export type Ratio = number | null;
export type Area = 'career' | 'business';

/** Display metadata for a project. `color` is any CSS colour, e.g. "var(--project-career)" or "#3987e5". */
export interface ProjectMeta {
  id: Id;
  name: string;
  area: Area;
  color: string;
}

/** What a piece of evidence points at (one row in one table). */
export type EvidenceType =
  | 'interval' // activity_intervals
  | 'block' // plan_blocks
  | 'checkin' // checkins
  | 'session' // sessions
  | 'task' // tasks
  | 'goal' // goals
  | 'goal_progress' // goal_progress
  | 'inbox_item' // inbox_items
  | 'review'; // reviews

/** A clickable reference to a record. `label` is the human text on the chip. */
export interface EvidenceRef {
  type: EvidenceType;
  id: Id;
  label?: string;
}

/** Ids behind a computed number (same shape as logic's `evidence: { interval_ids, block_ids }`). */
export interface MetricEvidence {
  interval_ids?: Id[];
  block_ids?: Id[];
  checkin_ids?: Id[];
  task_ids?: Id[];
  progress_ids?: Id[];
}

/* ------------------------------------------------------------------ 1. Planned vs recorded */

export interface DayPlanVsRecorded {
  date: LocalDate;
  /** project_id → planned WORK minutes (fixed/flexible blocks; breaks excluded). */
  planned_by_project: Record<Id, number>;
  /** project_id → recorded work minutes (sources timer + confirmed, is_work = true). */
  recorded_by_project: Record<Id, number>;
  planned_minutes: number;
  recorded_minutes: number;
  /** max(0, planned_minutes − recorded_minutes). Always drawn, never hidden. */
  untracked_minutes: number;
  evidence?: MetricEvidence;
}

/* ------------------------------------------------------------------ 2. 60/40 allocation */

export interface WeekAllocation {
  /** Monday (or configured week start) of the week. */
  week_start: LocalDate;
  career_minutes: number;
  business_minutes: number;
  /** career_minutes ÷ (career + business). null when nothing was recorded. */
  career_share: Ratio;
  evidence?: MetricEvidence;
}

/* ------------------------------------------------------------------ 3. Goal effort vs result */

export interface GoalIndicatorProgress {
  indicator_id: Id;
  name: string;
  /** Count this week. */
  count: number;
  weekly_target: number;
}

export type GoalResult =
  | { kind: 'numeric'; current_value: number; target_value: number; unit?: string | null }
  | { kind: 'binary'; done: boolean; indicators: GoalIndicatorProgress[] };

export type GoalStatus = 'active' | 'done' | 'paused' | 'dropped';

export interface GoalEffortResult {
  goal_id: Id;
  title: string;
  project_id: Id | null;
  status: GoalStatus;
  /** Recorded minutes linked to the goal (via task or project) in the period. */
  effort_minutes: number;
  /** goals.weekly_commit_minutes; null = no commitment set. */
  weekly_commit_minutes: number | null;
  result: GoalResult;
  deadline?: LocalDate | null;
  evidence?: MetricEvidence;
}

/* ------------------------------------------------------------------ 4. Coverage */

export interface DayCoverage {
  date: LocalDate;
  planned_minutes: number;
  /** recorded minutes inside planned work blocks ÷ planned work minutes. */
  coverage: Ratio;
  /** matching recorded minutes ÷ recorded minutes inside planned blocks. */
  plan_match: Ratio;
  evidence?: MetricEvidence;
}

/* ------------------------------------------------------------------ 5. Goal effort over time */

export interface GoalEffortWeek {
  week_start: LocalDate;
  effort_minutes: number;
  evidence?: MetricEvidence;
}

/* ------------------------------------------------------------------ 6. Reviews */

/** One sentence of the AI summary. Rendered as plain text, followed by its evidence chips. */
export interface ReviewClaim {
  id: Id;
  text: string;
  evidence: EvidenceRef[];
}

export interface ReviewSummary {
  /** At most 5. Extra claims are dropped by the component. */
  claims: ReviewClaim[];
  generated_at?: string;
  model?: string;
}

/** The ONE suggested change. `command` is what Apply would run through the command bus. */
export interface SuggestedChange {
  id: Id;
  title: string;
  rationale: string;
  evidence: EvidenceRef[];
  apply_label?: string;
  command?: { name: string; input: unknown };
}

export type ApplyState = 'idle' | 'applying' | 'applied' | 'error';

/** Daily review: planned vs recorded per project for one day. */
export interface ProjectDayTotals {
  project_id: Id;
  planned_minutes: number;
  recorded_minutes: number;
  evidence?: MetricEvidence;
}

/** SPEC §9 deviation event: ≥ 10 contiguous recorded minutes that differ from the plan. */
export interface DeviationEvent {
  id: Id;
  start_at: string;
  end_at: string;
  minutes: number;
  planned_project_id: Id | null;
  planned_title?: string | null;
  recorded_project_id: Id | null;
  recorded_label?: string | null;
  /** From check-in text, if any. */
  reason?: string | null;
  evidence: EvidenceRef[];
}

/* ------------------------------------------------------------------ 7. Headline stats */

export interface HeadlineStats {
  plan_match: Ratio;
  coverage: Ratio;
  career_share: Ratio;
  untracked_minutes?: number;
}
