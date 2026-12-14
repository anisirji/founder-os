/**
 * Deterministic report numbers (SPEC §9) on top of `@core/logic`. No AI, no I/O: the same rows give the same
 * numbers (S4-12). Every number carries the ids behind it so the UI and the AI narration can link to records.
 *
 * Interpretations follow the logic library (DECISIONS §15). Two places where it reads the spec differently from
 * the QA golden-week fixture are listed in tests/unit/reports/reports.test.ts (KNOWN_QA_DIFFERENCES).
 */
import {
  addLocalDays,
  careerShare,
  computeRangeMetrics,
  estimateAccuracy,
  goalEffort,
  goalResult,
  intersectRanges,
  isWorkBlock,
  localDateOf,
  localDayRange,
  mergeRanges,
  minutesInRange,
  recordedIntervalsIn,
  subtractRanges,
  type DeviationEvent as LogicDeviation,
  type Range,
} from '../logic';
import type { ReportData } from './data';

export const UNASSIGNED = 'unassigned';

/** num/den with the 0..1 value; null when den = 0 (never shown as 0 %). */
export interface RatioValue {
  num: number;
  den: number;
  value: number;
  /** round(100 · num / den, 2) — what tests and data-value attributes compare. */
  pct: number;
}

export const ratioOf = (num: number, den: number): RatioValue | null =>
  den > 0 ? { num: round2(num), den: round2(den), value: num / den, pct: round2((100 * num) / den) } : null;

export const round2 = (n: number) => Math.round(n * 100) / 100;

export interface PeriodMetrics {
  planned_work_min: number;
  /** recorded (timer + confirmed, any is_work — logic resolution 4) inside planned work blocks */
  recorded_in_plan_min: number;
  /** recorded minutes inside judgeable blocks (the plan match denominator) */
  judged_in_plan_min: number;
  matched_min: number;
  untracked_min: number;
  /** recorded work minutes (timer + confirmed, is_work = true) */
  recorded_work_min: number;
  /** recorded work minutes outside every planned work block */
  unplanned_work_min: number;
  career_min: number;
  business_min: number;
  unassigned_min: number;
  tracking_coverage: RatioValue | null;
  plan_match: RatioValue | null;
  career_share: RatioValue | null;
  career_target: number;
  /** null when no work was recorded */
  meets_career_target: boolean | null;
  planned_career_share: RatioValue | null;
  deviation_count: number;
  deviation_min: number;
  /** recorded non-work minutes inside planned work blocks (DECISIONS §25) */
  breaks_in_plan_min: number;
  /** "break ran over by N min" (≥ 15 over the planned break blocks), else null */
  break_ran_over_min: number | null;
}

export interface ReportDeviation {
  id: string;
  date: string;
  start_at: string;
  end_at: string;
  minutes: number;
  block_id: string;
  planned: { title: string; project_id: string | null; task_id: string | null };
  recorded: Array<{
    project_id: string | null;
    task_id: string | null;
    label: string | null;
    minutes: number;
  }>;
  reason: string | null;
  checkin_id: string | null;
  interval_ids: string[];
}

export interface DayReport {
  date: string;
  range: Range;
  metrics: PeriodMetrics;
  planned_by_project: Record<string, number>;
  recorded_by_project: Record<string, number>;
  deviations: ReportDeviation[];
  untracked_ranges: Array<Range & { block_ids: string[] }>;
  evidence: { block_ids: string[]; interval_ids: string[]; checkin_ids: string[] };
}

/** Planned work minutes per project (union per project, clipped to range). Unassigned blocks → "unassigned". */
export function plannedByProject(range: Range, data: ReportData): Record<string, number> {
  const groups = new Map<string, Range[]>();
  for (const b of data.blocks) {
    if (!isWorkBlock(b)) continue;
    const k = b.project_id ?? UNASSIGNED;
    const list = groups.get(k) ?? [];
    list.push(b);
    groups.set(k, list);
  }
  const out: Record<string, number> = {};
  for (const p of data.projects) out[p.id] = 0;
  for (const [k, list] of groups) out[k] = round2(minutesInRange(mergeRanges(list), range));
  return out;
}

/** Recorded work minutes (is_work) per project. */
export function recordedByProject(range: Range, data: ReportData): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of data.projects) out[p.id] = 0;
  for (const i of recordedIntervalsIn(range, data.intervals)) {
    if (!i.is_work) continue;
    const k = i.project_id ?? UNASSIGNED;
    out[k] = round2((out[k] ?? 0) + (Date.parse(i.end_at) - Date.parse(i.start_at)) / 60_000);
  }
  return out;
}

function mapDeviation(d: LogicDeviation, tz: string): ReportDeviation {
  return {
    id: `dev:${d.block_id}:${d.start_at}`,
    date: localDateOf(d.start_at, tz),
    start_at: d.start_at,
    end_at: d.end_at,
    minutes: round2(d.minutes),
    block_id: d.block_id,
    planned: d.planned,
    recorded: d.recorded.map((r) => ({ ...r, minutes: round2(r.minutes) })),
    reason: d.reason,
    checkin_id: d.checkin_id,
    interval_ids: d.interval_ids,
  };
}

/** All §9 range metrics for one range. */
export function periodReport(
  range: Range,
  data: ReportData,
  opts: { tz: string; careerTarget: number; date?: string },
): DayReport {
  const m = computeRangeMetrics(range, data);
  const share = careerShare(range, data.intervals, data.projects);
  const planned = plannedByProject(range, data);
  const recorded = recordedByProject(range, data);

  // unplanned work = is_work recorded minutes outside the planned work union
  const plannedUnion = intersectRanges(mergeRanges(data.blocks.filter((b) => isWorkBlock(b))), [range]);
  const workRec = recordedIntervalsIn(range, data.intervals).filter((i) => i.is_work);
  const unplanned = minutesInRange(subtractRanges(mergeRanges(workRec), plannedUnion), range);

  const careerIds = new Set(data.projects.filter((p) => p.area === 'career').map((p) => p.id));
  const plannedCareer = Object.entries(planned)
    .filter(([k]) => careerIds.has(k))
    .reduce((s, [, v]) => s + v, 0);

  const deviations = m.deviations.map((d) => mapDeviation(d, opts.tz));
  const total = share.total_work_minutes;
  const checkinIds = new Set<string>();
  for (const d of deviations) if (d.checkin_id) checkinIds.add(d.checkin_id);

  const metrics: PeriodMetrics = {
    planned_work_min: round2(m.coverage.planned_work_minutes),
    recorded_in_plan_min: round2(m.coverage.recorded_in_plan_minutes),
    judged_in_plan_min: round2(m.plan_match.recorded_in_plan_minutes),
    matched_min: round2(m.plan_match.matched_minutes),
    untracked_min: round2(m.untracked.untracked_minutes),
    recorded_work_min: round2(total),
    unplanned_work_min: round2(unplanned),
    career_min: round2(share.career_minutes),
    business_min: round2(share.business_minutes),
    unassigned_min: round2(share.unassigned_minutes),
    tracking_coverage: ratioOf(m.coverage.recorded_in_plan_minutes, m.coverage.planned_work_minutes),
    plan_match: ratioOf(m.plan_match.matched_minutes, m.plan_match.recorded_in_plan_minutes),
    career_share: ratioOf(share.career_minutes, total),
    career_target: opts.careerTarget,
    meets_career_target: total > 0 ? share.career_minutes / total >= opts.careerTarget : null,
    planned_career_share: ratioOf(plannedCareer, m.coverage.planned_work_minutes),
    deviation_count: deviations.length,
    deviation_min: round2(deviations.reduce((s, d) => s + d.minutes, 0)),
    breaks_in_plan_min: round2(m.breaks.breaks_in_plan_minutes),
    break_ran_over_min: m.breaks.ran_over_minutes == null ? null : round2(m.breaks.ran_over_minutes),
  };
  return {
    date: opts.date ?? localDateOf(range.start_at, opts.tz),
    range,
    metrics,
    planned_by_project: planned,
    recorded_by_project: recorded,
    deviations,
    untracked_ranges: m.untracked.ranges,
    evidence: {
      block_ids: m.coverage.evidence.block_ids,
      interval_ids: [
        ...new Set([
          ...m.coverage.evidence.interval_ids,
          ...share.evidence.career_interval_ids,
          ...share.evidence.business_interval_ids,
          ...share.evidence.unassigned_interval_ids,
        ]),
      ],
      checkin_ids: [...checkinIds],
    },
  };
}

export interface TimeReport extends DayReport {
  period: 'day' | 'week';
  start: string;
  /** last local day included */
  end: string;
  timezone: string;
  days: DayReport[];
}

/** Day or week report: whole-period metrics plus one row per local day. */
export function timeReport(
  data: ReportData,
  opts: { period: 'day' | 'week'; start: string; tz: string; careerTarget: number },
): TimeReport {
  const n = opts.period === 'day' ? 1 : 7;
  const dates = Array.from({ length: n }, (_, i) => addLocalDays(opts.start, i));
  const range: Range = {
    start_at: localDayRange(dates[0]!, opts.tz).start_at,
    end_at: localDayRange(dates[n - 1]!, opts.tz).end_at,
  };
  const whole = periodReport(range, data, { ...opts, date: opts.start });
  const days =
    n === 1 ? [whole] : dates.map((d) => periodReport(localDayRange(d, opts.tz), data, { ...opts, date: d }));
  return {
    ...whole,
    period: opts.period,
    start: dates[0]!,
    end: dates[n - 1]!,
    timezone: opts.tz,
    days,
  };
}

// ---------------------------------------------------------------- goals

export interface GoalReportRow {
  goal_id: string;
  title: string;
  project_id: string | null;
  kind: 'binary' | 'numeric';
  status: 'active' | 'done' | 'paused' | 'dropped';
  deadline: string | null;
  unit: string | null;
  effort_min: number;
  weekly_commit_minutes: number | null;
  effort_ratio: number | null;
  via_task_interval_ids: string[];
  via_project_interval_ids: string[];
  result: {
    current: number | null;
    target: number | null;
    ratio: number | null;
    done: boolean;
    progress_ids: string[];
    indicators: Array<{
      indicator_id: string;
      name: string;
      weekly_target: number;
      actual: number;
      ratio: number | null;
      progress_ids: string[];
    }>;
  };
}

/** Goal effort (week) vs result for the given goals (default: active goals only, S4-06). */
export function goalRows(
  data: ReportData,
  weekRange: Range,
  tz: string,
  opts: { goalIds?: string[]; includeInactive?: boolean } = {},
): GoalReportRow[] {
  const wanted = data.goals.filter((g) =>
    opts.goalIds ? opts.goalIds.includes(g.id) : opts.includeInactive || g.status === 'active',
  );
  return wanted.map((g) => {
    const eff = goalEffort(g, weekRange, data.intervals, data.tasks);
    const res = goalResult(g, data.progress, data.indicators, weekRange, tz);
    return {
      goal_id: g.id,
      title: g.title,
      project_id: g.project_id,
      kind: g.kind,
      status: g.status,
      deadline: g.deadline ?? null,
      unit: g.unit ?? null,
      effort_min: round2(eff.minutes),
      weekly_commit_minutes: eff.weekly_commit_minutes,
      effort_ratio: eff.ratio,
      via_task_interval_ids: eff.evidence.via_task_interval_ids,
      via_project_interval_ids: eff.evidence.via_project_interval_ids,
      result: {
        current: res.current,
        target: res.target,
        ratio: res.ratio,
        done: res.done,
        progress_ids: res.evidence.progress_ids,
        indicators: res.indicators,
      },
    };
  });
}

export interface EstimateRow {
  project_id: string | null;
  samples: number;
  available: boolean;
  ratio: number | null;
  median_ratio: number | null;
  total_actual_minutes: number;
  total_estimate_minutes: number;
  task_ids: string[];
}

export function estimateRows(data: ReportData): EstimateRow[] {
  return estimateAccuracy(data.tasks, data.sessions).map((e) => ({
    project_id: e.project_id,
    samples: e.samples,
    available: e.available,
    ratio: e.ratio,
    median_ratio: e.median_ratio,
    total_actual_minutes: round2(e.total_actual_minutes),
    total_estimate_minutes: e.total_estimate_minutes,
    task_ids: e.evidence.task_ids,
  }));
}

/** Recorded career/business minutes for the local week starting `weekStart` (allocation chart). */
export function weekAllocation(data: ReportData, weekStart: string, tz: string) {
  const range: Range = {
    start_at: localDayRange(weekStart, tz).start_at,
    end_at: localDayRange(addLocalDays(weekStart, 6), tz).end_at,
  };
  const s = careerShare(range, data.intervals, data.projects);
  return {
    week_start: weekStart,
    career_minutes: round2(s.career_minutes),
    business_minutes: round2(s.business_minutes + s.unassigned_minutes),
    career_share: s.career_share,
    interval_ids: [...s.evidence.career_interval_ids, ...s.evidence.business_interval_ids],
  };
}
