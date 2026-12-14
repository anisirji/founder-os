/**
 * Metrics with the exact SPEC §9 definitions. Every result carries evidence ids so the UI and
 * the AI review can link each number back to records.
 *
 * Shared definitions (see README "Spec ambiguities" for why):
 *  - Recorded time = active activity_intervals with source `timer` or `confirmed`.
 *  - Planned work blocks = current plan_blocks (not deleted, not superseded) whose kind is
 *    fixed / flexible / meeting. `break` blocks are not planned work.
 *  - Planned work minutes = UNION of planned work blocks inside the range (overlapping blocks
 *    are not double-counted).
 *  - An interval matches a block when: both have a task_id → task ids equal; otherwise the
 *    block's project_id equals the interval's project_id. A block with neither task nor project
 *    (e.g. an unassigned Google meeting) cannot be judged and is ignored for plan match and
 *    deviations (it still counts for coverage/untracked).
 *  - Break in planned time (DECISIONS §25, overrides resolution 4 for these metrics): recorded
 *    NON-work time (`is_work = false`, e.g. lunch) inside planned work blocks is its own category.
 *    It is not covered work (coverage and plan match use work time only), not untracked
 *    (untracked = planned work − recorded work − recorded breaks) and not a deviation. Breaks in
 *    planned time that exceed the day's planned break blocks by ≥ 15 min are reported as
 *    "break ran over by N min" (`breaksInPlan`).
 *  - Wording: "plan match", never "productive".
 */
import type {
  ActivityInterval,
  Area,
  Checkin,
  Goal,
  GoalIndicator,
  GoalProgress,
  Id,
  IsoUtc,
  PlanBlock,
  Project,
  Range,
  Session,
  Task,
  TimeZone,
} from './types';
import {
  intersectRanges,
  isRecordedSource,
  mergeRanges,
  minutesInRange,
  overlapMinutes,
  sessionMinutes,
  subtractRanges,
} from './intervals';
import { isCurrentBlock, isWorkBlock } from './plan';
import { MINUTE_MS, isActive, localDateOf, localWeekRange, toIso, toMs } from './time';

export const CAREER_TARGET_SHARE = 0.6;
export const DEVIATION_MIN_MINUTES = 10;
export const ESTIMATE_MIN_SAMPLES = 5;
/** A break overrun is reported only from this many minutes (DECISIONS §25). */
export const BREAK_OVERRUN_MIN_MINUTES = 15;

const ratio = (num: number, den: number): number | null => (den > 0 ? num / den : null);

/** Recorded (timer/confirmed, active) intervals overlapping the range, clipped to it. */
export function recordedIntervalsIn(
  range: Range,
  intervals: readonly ActivityInterval[],
): ActivityInterval[] {
  const rs = toMs(range.start_at);
  const re = toMs(range.end_at);
  const out: ActivityInterval[] = [];
  for (const i of intervals) {
    if (!isActive(i) || !isRecordedSource(i.source)) continue;
    const s = Math.max(rs, toMs(i.start_at));
    const e = Math.min(re, toMs(i.end_at));
    if (e > s) out.push({ ...i, start_at: toIso(s), end_at: toIso(e) });
  }
  return out.sort((a, b) => toMs(a.start_at) - toMs(b.start_at) || a.id.localeCompare(b.id));
}

/** Recorded intervals that are work (`is_work = true`); non-work recorded time is a break. */
function recordedWorkIn(range: Range, intervals: readonly ActivityInterval[]): ActivityInterval[] {
  return recordedIntervalsIn(range, intervals).filter((i) => i.is_work);
}

function recordedBreaksIn(range: Range, intervals: readonly ActivityInterval[]): ActivityInterval[] {
  return recordedIntervalsIn(range, intervals).filter((i) => !i.is_work);
}

function workBlocksIn(range: Range, blocks: readonly PlanBlock[]): PlanBlock[] {
  return blocks
    .filter((b) => isWorkBlock(b) && overlapMinutes(b, range) > 0)
    .sort((a, b) => toMs(a.start_at) - toMs(b.start_at) || a.id.localeCompare(b.id));
}

export function intervalMatchesBlock(
  i: Pick<ActivityInterval, 'project_id' | 'task_id'>,
  b: PlanBlock,
): boolean {
  if (b.task_id && i.task_id) return b.task_id === i.task_id;
  if (b.project_id != null) return i.project_id === b.project_id;
  return false;
}

function isJudgeable(b: PlanBlock): boolean {
  return b.task_id != null || b.project_id != null;
}

/** A recorded piece cut at block boundaries, with the work blocks covering it. */
interface Piece {
  s: number;
  e: number;
  interval: ActivityInterval;
  blocks: PlanBlock[];
}

function cutPieces(recorded: ActivityInterval[], blocks: PlanBlock[]): Piece[] {
  const pieces: Piece[] = [];
  for (const i of recorded) {
    const s = toMs(i.start_at);
    const e = toMs(i.end_at);
    const cuts = new Set<number>([s, e]);
    for (const b of blocks) {
      const bs = toMs(b.start_at);
      const be = toMs(b.end_at);
      if (bs > s && bs < e) cuts.add(bs);
      if (be > s && be < e) cuts.add(be);
    }
    const pts = [...cuts].sort((a, b) => a - b);
    for (let k = 0; k + 1 < pts.length; k++) {
      const ps = pts[k]!;
      const pe = pts[k + 1]!;
      const covering = blocks.filter((b) => toMs(b.start_at) <= ps && toMs(b.end_at) >= pe);
      pieces.push({ s: ps, e: pe, interval: i, blocks: covering });
    }
  }
  return pieces.sort((a, b) => a.s - b.s);
}

// ---------------------------------------------------------------------------
// Tracking coverage + untracked
// ---------------------------------------------------------------------------

export interface CoverageResult {
  planned_work_minutes: number;
  /** recorded WORK minutes inside planned work blocks */
  recorded_in_plan_minutes: number;
  /** recorded non-work minutes inside planned work blocks (not coverage, not untracked) */
  breaks_in_plan_minutes: number;
  /** recorded_in_plan ÷ planned_work; null when nothing was planned. */
  coverage: number | null;
  evidence: { block_ids: Id[]; interval_ids: Id[] };
}

/** Tracking coverage = recorded work minutes inside planned work blocks ÷ planned work minutes. */
export function trackingCoverage(
  range: Range,
  intervals: readonly ActivityInterval[],
  blocks: readonly PlanBlock[],
): CoverageResult {
  const wb = workBlocksIn(range, blocks);
  const planned = mergeRanges(wb).flatMap((r) => intersectRanges([r], [range]));
  const plannedMin = minutesInRange(planned, range);
  const rec = recordedWorkIn(range, intervals);
  const inPlan = intersectRanges(mergeRanges(rec), planned);
  const recMin = minutesInRange(inPlan, range);
  // a minute recorded as both work and break counts as work
  const breaks = subtractRanges(
    intersectRanges(mergeRanges(recordedBreaksIn(range, intervals)), planned),
    inPlan,
  );
  return {
    planned_work_minutes: plannedMin,
    recorded_in_plan_minutes: recMin,
    breaks_in_plan_minutes: minutesInRange(breaks, range),
    coverage: ratio(recMin, plannedMin),
    evidence: {
      block_ids: wb.map((b) => b.id),
      interval_ids: rec.filter((i) => intersectRanges([i], planned).length > 0).map((i) => i.id),
    },
  };
}

export interface UntrackedResult {
  planned_work_minutes: number;
  /** planned work − recorded work − recorded breaks inside them. Never negative. */
  untracked_minutes: number;
  /** recorded non-work minutes inside planned work (reported on their own, DECISIONS §25) */
  breaks_in_plan_minutes: number;
  /** The untracked parts of planned work blocks. */
  ranges: Array<Range & { block_ids: Id[] }>;
}

/** Untracked = planned work − recorded work − recorded breaks (inside the plan). Shown separately. */
export function untracked(
  range: Range,
  intervals: readonly ActivityInterval[],
  blocks: readonly PlanBlock[],
): UntrackedResult {
  const wb = workBlocksIn(range, blocks);
  const planned = intersectRanges(mergeRanges(wb), [range]);
  const plannedMin = minutesInRange(planned, range);
  const gaps = subtractRanges(planned, recordedIntervalsIn(range, intervals));
  const work = intersectRanges(mergeRanges(recordedWorkIn(range, intervals)), planned);
  const breaks = subtractRanges(
    intersectRanges(mergeRanges(recordedBreaksIn(range, intervals)), planned),
    work,
  );
  return {
    planned_work_minutes: plannedMin,
    untracked_minutes: minutesInRange(gaps, range),
    breaks_in_plan_minutes: minutesInRange(breaks, range),
    ranges: gaps.map((g) => ({
      ...g,
      block_ids: wb.filter((b) => overlapMinutes(b, g) > 0).map((b) => b.id),
    })),
  };
}

// ---------------------------------------------------------------------------
// Plan match + deviation events
// ---------------------------------------------------------------------------

export interface PlanMatchResult {
  /** Recorded WORK minutes inside judgeable planned work blocks (breaks are excluded). */
  recorded_in_plan_minutes: number;
  matched_minutes: number;
  /** matched ÷ recorded_in_plan; null when nothing was recorded inside the plan. */
  plan_match: number | null;
  evidence: { matched_interval_ids: Id[]; mismatched_interval_ids: Id[]; block_ids: Id[] };
}

/**
 * Plan match = recorded minutes whose project/task equals the overlapping planned block ÷
 * recorded minutes inside planned blocks. Where blocks overlap each other, a minute matches
 * if it matches ANY of them.
 */
export function planMatch(
  range: Range,
  intervals: readonly ActivityInterval[],
  blocks: readonly PlanBlock[],
): PlanMatchResult {
  const wb = workBlocksIn(range, blocks).filter(isJudgeable);
  const pieces = cutPieces(recordedWorkIn(range, intervals), wb).filter((p) => p.blocks.length > 0);
  let inside = 0;
  let matched = 0;
  const m = new Set<Id>();
  const mm = new Set<Id>();
  const bids = new Set<Id>();
  for (const p of pieces) {
    const mins = (p.e - p.s) / MINUTE_MS;
    inside += mins;
    p.blocks.forEach((b) => bids.add(b.id));
    if (p.blocks.some((b) => intervalMatchesBlock(p.interval, b))) {
      matched += mins;
      m.add(p.interval.id);
    } else {
      mm.add(p.interval.id);
    }
  }
  return {
    recorded_in_plan_minutes: inside,
    matched_minutes: matched,
    plan_match: ratio(matched, inside),
    evidence: { matched_interval_ids: [...m], mismatched_interval_ids: [...mm], block_ids: [...bids] },
  };
}

export interface DeviationEvent {
  start_at: IsoUtc;
  end_at: IsoUtc;
  minutes: number;
  block_id: Id;
  planned: { title: string; project_id: Id | null; task_id: Id | null };
  /** What was recorded instead, aggregated by project/task. */
  recorded: Array<{ project_id: Id | null; task_id: Id | null; label: string | null; minutes: number }>;
  interval_ids: Id[];
  /** Reason taken from check-in text, when there is one. */
  reason: string | null;
  checkin_id: Id | null;
}

/**
 * Deviation events = contiguous recorded time ≥ 10 min (inside one planned work block) that
 * differs from that block. Contiguous mismatched pieces under the same block join into one
 * event even if they come from several intervals. Recorded time outside any planned block is
 * not a deviation. Reason = raw_text of the check-in linked from the intervals
 * (checkin_id), else of the answered check-in whose period overlaps the event most.
 */
export function deviationEvents(
  range: Range,
  intervals: readonly ActivityInterval[],
  blocks: readonly PlanBlock[],
  checkins: readonly Checkin[] = [],
  minMinutes = DEVIATION_MIN_MINUTES,
): DeviationEvent[] {
  const wb = workBlocksIn(range, blocks).filter(isJudgeable);
  // breaks in planned time are not deviations (DECISIONS §25)
  const pieces = cutPieces(recordedWorkIn(range, intervals), wb).filter(
    (p) => p.blocks.length > 0 && !p.blocks.some((b) => intervalMatchesBlock(p.interval, b)),
  );

  type Group = { s: number; e: number; block: PlanBlock; pieces: Piece[] };
  const groups: Group[] = [];
  for (const p of pieces) {
    const block = p.blocks[0]!;
    const last = groups[groups.length - 1];
    if (last && last.block.id === block.id && last.e === p.s) {
      last.e = p.e;
      last.pieces.push(p);
    } else {
      groups.push({ s: p.s, e: p.e, block, pieces: [p] });
    }
  }

  const answered = checkins.filter((c) => isActive(c) && c.status === 'answered');
  const byId = new Map(answered.map((c) => [c.id, c]));

  return groups
    .filter((g) => (g.e - g.s) / MINUTE_MS >= minMinutes)
    .map((g) => {
      const agg = new Map<
        string,
        { project_id: Id | null; task_id: Id | null; label: string | null; minutes: number }
      >();
      for (const p of g.pieces) {
        const k = `${p.interval.project_id}|${p.interval.task_id ?? ''}|${p.interval.label ?? ''}`;
        const cur = agg.get(k) ?? {
          project_id: p.interval.project_id,
          task_id: p.interval.task_id ?? null,
          label: p.interval.label ?? null,
          minutes: 0,
        };
        cur.minutes += (p.e - p.s) / MINUTE_MS;
        agg.set(k, cur);
      }
      const intervalIds = [...new Set(g.pieces.map((p) => p.interval.id))];
      const event: Range = { start_at: toIso(g.s), end_at: toIso(g.e) };

      let checkin: Checkin | null = null;
      for (const p of g.pieces) {
        const c = p.interval.checkin_id ? byId.get(p.interval.checkin_id) : undefined;
        if (c && c.raw_text) {
          checkin = c;
          break;
        }
      }
      if (!checkin) {
        let best = 0;
        for (const c of answered) {
          if (!c.raw_text) continue;
          const ov = overlapMinutes({ start_at: c.period_start, end_at: c.period_end }, event);
          if (ov > best) {
            best = ov;
            checkin = c;
          }
        }
      }
      return {
        start_at: event.start_at,
        end_at: event.end_at,
        minutes: (g.e - g.s) / MINUTE_MS,
        block_id: g.block.id,
        planned: { title: g.block.title, project_id: g.block.project_id, task_id: g.block.task_id ?? null },
        recorded: [...agg.values()].sort((a, b) => b.minutes - a.minutes),
        interval_ids: intervalIds,
        reason: checkin?.raw_text ?? null,
        checkin_id: checkin?.id ?? null,
      };
    });
}

// ---------------------------------------------------------------------------
// Breaks in planned time (DECISIONS §25)
// ---------------------------------------------------------------------------

export interface BreaksResult {
  /** recorded non-work minutes inside planned work blocks */
  breaks_in_plan_minutes: number;
  /** minutes of current `break` blocks in the range (union) */
  planned_break_minutes: number;
  /** recorded non-work minutes inside planned time (work blocks and break blocks) */
  recorded_break_minutes: number;
  /** recorded breaks − planned breaks (never negative) */
  overrun_minutes: number;
  /** "break ran over by N min": the overrun when it is ≥ 15 min, else null */
  ran_over_minutes: number | null;
  evidence: { interval_ids: Id[]; break_block_ids: Id[]; work_block_ids: Id[] };
}

/**
 * Breaks in planned time. Non-work recorded time inside planned work blocks is reported here instead of in
 * coverage, plan match, deviations or untracked. A break that runs past the day's planned break blocks shows
 * as "break ran over by N min" once the recorded breaks (inside work and break blocks) exceed the planned
 * break minutes by ≥ 15 min, so long breaks stay visible without being called failures.
 */
export function breaksInPlan(
  range: Range,
  intervals: readonly ActivityInterval[],
  blocks: readonly PlanBlock[],
  minOverrun = BREAK_OVERRUN_MIN_MINUTES,
): BreaksResult {
  const wb = workBlocksIn(range, blocks);
  const bb = blocks
    .filter((b) => isCurrentBlock(b) && b.kind === 'break' && overlapMinutes(b, range) > 0)
    .sort((a, b) => toMs(a.start_at) - toMs(b.start_at) || a.id.localeCompare(b.id));
  const plannedWork = intersectRanges(mergeRanges(wb), [range]);
  const plannedBreak = intersectRanges(mergeRanges(bb), [range]);
  const work = intersectRanges(mergeRanges(recordedWorkIn(range, intervals)), plannedWork);
  const brk = recordedBreaksIn(range, intervals);
  const brkMerged = mergeRanges(brk);
  const inWork = subtractRanges(intersectRanges(brkMerged, plannedWork), work);
  const inPlanned = subtractRanges(
    intersectRanges(brkMerged, mergeRanges([...plannedWork, ...plannedBreak])),
    work,
  );
  const breaksInWork = minutesInRange(inWork, range);
  const plannedBreakMin = minutesInRange(plannedBreak, range);
  const recordedBreakMin = minutesInRange(inPlanned, range);
  const overrun = Math.max(0, recordedBreakMin - plannedBreakMin);
  return {
    breaks_in_plan_minutes: breaksInWork,
    planned_break_minutes: plannedBreakMin,
    recorded_break_minutes: recordedBreakMin,
    overrun_minutes: overrun,
    ran_over_minutes: overrun >= minOverrun ? overrun : null,
    evidence: {
      interval_ids: brk.filter((i) => intersectRanges([i], inWork).length > 0).map((i) => i.id),
      break_block_ids: bb.map((b) => b.id),
      work_block_ids: wb.filter((b) => intersectRanges([b], inWork).length > 0).map((b) => b.id),
    },
  };
}

// ---------------------------------------------------------------------------
// Career share
// ---------------------------------------------------------------------------

export interface CareerShareResult {
  range: Range;
  career_minutes: number;
  business_minutes: number;
  /** Work minutes with no project or an unknown project (in the denominator). */
  unassigned_minutes: number;
  total_work_minutes: number;
  /** career ÷ total; null when no work was recorded. */
  career_share: number | null;
  business_share: number | null;
  target_career_share: number;
  /** career_share − target; null when no data. */
  delta_from_target: number | null;
  evidence: { career_interval_ids: Id[]; business_interval_ids: Id[]; unassigned_interval_ids: Id[] };
}

/**
 * Career share = career work minutes ÷ all recorded work minutes (timer + confirmed,
 * is_work = true) inside `range`. The spec evaluates it weekly: use `weeklyCareerShare`.
 */
export function careerShare(
  range: Range,
  intervals: readonly ActivityInterval[],
  projects: readonly Project[],
): CareerShareResult {
  const areaOf = new Map<Id, Area>(projects.map((p) => [p.id, p.area]));
  const buckets: Record<'career' | 'business' | 'unassigned', { min: number; ids: Id[] }> = {
    career: { min: 0, ids: [] },
    business: { min: 0, ids: [] },
    unassigned: { min: 0, ids: [] },
  };
  for (const i of recordedIntervalsIn(range, intervals)) {
    if (!i.is_work) continue;
    const area = i.project_id ? areaOf.get(i.project_id) : undefined;
    const b = buckets[area ?? 'unassigned'];
    b.min += (toMs(i.end_at) - toMs(i.start_at)) / MINUTE_MS;
    b.ids.push(i.id);
  }
  const total = buckets.career.min + buckets.business.min + buckets.unassigned.min;
  const share = ratio(buckets.career.min, total);
  return {
    range,
    career_minutes: buckets.career.min,
    business_minutes: buckets.business.min,
    unassigned_minutes: buckets.unassigned.min,
    total_work_minutes: total,
    career_share: share,
    business_share: ratio(buckets.business.min, total),
    target_career_share: CAREER_TARGET_SHARE,
    delta_from_target: share == null ? null : share - CAREER_TARGET_SHARE,
    evidence: {
      career_interval_ids: buckets.career.ids,
      business_interval_ids: buckets.business.ids,
      unassigned_interval_ids: buckets.unassigned.ids,
    },
  };
}

/** Career share for the local week (Mon–Sun by default) containing `now`. */
export function weeklyCareerShare(
  now: IsoUtc,
  tz: TimeZone,
  intervals: readonly ActivityInterval[],
  projects: readonly Project[],
  weekStartsOn: 0 | 1 = 1,
): CareerShareResult {
  return careerShare(localWeekRange(now, tz, weekStartsOn), intervals, projects);
}

// ---------------------------------------------------------------------------
// Goals
// ---------------------------------------------------------------------------

export interface GoalEffortResult {
  goal_id: Id;
  minutes: number;
  weekly_commit_minutes: number | null;
  /** minutes ÷ weekly_commit; null without a commit. */
  ratio: number | null;
  evidence: { interval_ids: Id[]; via_task_interval_ids: Id[]; via_project_interval_ids: Id[] };
}

/**
 * Goal effort = recorded work minutes linked to the goal vs weekly_commit_minutes.
 * Link rule: an interval counts when its task's goal_id is this goal (via task); otherwise,
 * when its task is NOT linked to another goal and its project equals the goal's project
 * (via project). So time on a task for goal B never counts toward goal A of the same project.
 * Pass a week range (weekly_commit is weekly).
 */
export function goalEffort(
  goal: Goal,
  range: Range,
  intervals: readonly ActivityInterval[],
  tasks: readonly Task[],
): GoalEffortResult {
  const taskGoal = new Map<Id, Id | null>(tasks.filter(isActive).map((t) => [t.id, t.goal_id ?? null]));
  let minutes = 0;
  const viaTask: Id[] = [];
  const viaProject: Id[] = [];
  for (const i of recordedIntervalsIn(range, intervals)) {
    if (!i.is_work) continue;
    const tg = i.task_id ? (taskGoal.get(i.task_id) ?? null) : null;
    let counted = false;
    if (tg === goal.id) {
      viaTask.push(i.id);
      counted = true;
    } else if (tg == null && goal.project_id != null && i.project_id === goal.project_id) {
      viaProject.push(i.id);
      counted = true;
    }
    if (counted) minutes += (toMs(i.end_at) - toMs(i.start_at)) / MINUTE_MS;
  }
  const commit = goal.weekly_commit_minutes ?? null;
  return {
    goal_id: goal.id,
    minutes,
    weekly_commit_minutes: commit,
    ratio: commit && commit > 0 ? minutes / commit : null,
    evidence: {
      interval_ids: [...viaTask, ...viaProject],
      via_task_interval_ids: viaTask,
      via_project_interval_ids: viaProject,
    },
  };
}

export interface IndicatorResult {
  indicator_id: Id;
  name: string;
  weekly_target: number;
  actual: number;
  ratio: number | null;
  progress_ids: Id[];
}

export interface GoalResultValue {
  goal_id: Id;
  kind: Goal['kind'];
  /** numeric: current value used (goal.current_value, else sum of progress deltas). */
  current: number | null;
  target: number | null;
  /** numeric: current ÷ target (not capped); null when no target. */
  ratio: number | null;
  /** binary: status === 'done'. numeric: current >= target. */
  done: boolean;
  indicators: IndicatorResult[];
  evidence: { progress_ids: Id[] };
}

/**
 * Goal result. Numeric → current/target. Binary → done or not. Both include leading
 * indicators: progress rows with `indicator_id` dated inside the local week of `range`.
 */
export function goalResult(
  goal: Goal,
  progress: readonly GoalProgress[],
  indicators: readonly GoalIndicator[],
  range: Range,
  tz: TimeZone,
): GoalResultValue {
  const rows = progress.filter((p) => isActive(p) && p.goal_id === goal.id);
  const firstDate = localDateOf(range.start_at, tz);
  const endDateExclusive = localDateOf(range.end_at, tz);
  const inRange = (d: string) => d >= firstDate && d < endDateExclusive;

  const inds: IndicatorResult[] = indicators
    .filter((x) => isActive(x) && x.goal_id === goal.id)
    .map((x) => {
      const hits = rows.filter((p) => p.indicator_id === x.id && inRange(p.date));
      const actual = hits.reduce((s, p) => s + p.value_delta, 0);
      return {
        indicator_id: x.id,
        name: x.name,
        weekly_target: x.weekly_target,
        actual,
        ratio: x.weekly_target > 0 ? actual / x.weekly_target : null,
        progress_ids: hits.map((p) => p.id),
      };
    });

  if (goal.kind === 'binary') {
    return {
      goal_id: goal.id,
      kind: 'binary',
      current: null,
      target: null,
      ratio: null,
      done: goal.status === 'done',
      indicators: inds,
      evidence: { progress_ids: rows.map((p) => p.id) },
    };
  }
  const current =
    goal.current_value ?? rows.filter((p) => !p.indicator_id).reduce((s, p) => s + p.value_delta, 0);
  const target = goal.target_value ?? null;
  return {
    goal_id: goal.id,
    kind: 'numeric',
    current,
    target,
    ratio: target && target > 0 ? current / target : null,
    done: goal.status === 'done' || (target != null && current >= target),
    indicators: inds,
    evidence: { progress_ids: rows.filter((p) => !p.indicator_id).map((p) => p.id) },
  };
}

// ---------------------------------------------------------------------------
// Estimate accuracy
// ---------------------------------------------------------------------------

export interface EstimateAccuracyResult {
  project_id: Id | null;
  samples: number;
  /** True once samples >= 5 (the UI only shows the number then). */
  available: boolean;
  /** Σ actual ÷ Σ estimate over comparable tasks; null until available. */
  ratio: number | null;
  /** Median of per-task actual/estimate; null until available. */
  median_ratio: number | null;
  total_actual_minutes: number;
  total_estimate_minutes: number;
  evidence: { task_ids: Id[]; session_ids: Id[] };
}

/**
 * Estimate accuracy per project = actual session minutes ÷ estimate.
 * Comparable task: status `done`, estimate_min > 0, ≥ 1 stopped session with > 0 net minutes
 * (actual = Σ (ended_at − started_at − paused_ms) over its stopped sessions).
 * The ratio is only reported after ≥ `minSamples` (default 5) comparable tasks.
 */
export function estimateAccuracy(
  tasks: readonly Task[],
  sessions: readonly Session[],
  minSamples = ESTIMATE_MIN_SAMPLES,
): EstimateAccuracyResult[] {
  const sessByTask = new Map<Id, Session[]>();
  for (const s of sessions) {
    if (!isActive(s) || !s.task_id || !s.ended_at) continue;
    const list = sessByTask.get(s.task_id) ?? [];
    list.push(s);
    sessByTask.set(s.task_id, list);
  }
  const byProject = new Map<
    string,
    { project_id: Id | null; rows: Array<{ task: Task; actual: number; sessions: Session[] }> }
  >();
  for (const t of tasks) {
    if (!isActive(t) || t.status !== 'done' || !t.estimate_min || t.estimate_min <= 0) continue;
    const ss = sessByTask.get(t.id) ?? [];
    const actual = ss.reduce((sum, s) => sum + sessionMinutes(s), 0);
    if (actual <= 0) continue;
    const key = t.project_id ?? '';
    const bucket = byProject.get(key) ?? { project_id: t.project_id, rows: [] };
    bucket.rows.push({ task: t, actual, sessions: ss });
    byProject.set(key, bucket);
  }
  return [...byProject.values()]
    .map(({ project_id, rows }) => {
      const totalA = rows.reduce((s, r) => s + r.actual, 0);
      const totalE = rows.reduce((s, r) => s + (r.task.estimate_min ?? 0), 0);
      const available = rows.length >= minSamples;
      const per = rows.map((r) => r.actual / (r.task.estimate_min as number)).sort((a, b) => a - b);
      const mid = Math.floor(per.length / 2);
      const median = per.length % 2 ? per[mid]! : (per[mid - 1]! + per[mid]!) / 2;
      return {
        project_id,
        samples: rows.length,
        available,
        ratio: available ? totalA / totalE : null,
        median_ratio: available ? median : null,
        total_actual_minutes: totalA,
        total_estimate_minutes: totalE,
        evidence: {
          task_ids: rows.map((r) => r.task.id),
          session_ids: rows.flatMap((r) => r.sessions.map((s) => s.id)),
        },
      };
    })
    .sort((a, b) => String(a.project_id).localeCompare(String(b.project_id)));
}

/**
 * Suggest an estimate from history: estimate × ratio, rounded to 5 minutes (min 5).
 * Returns null when the project's accuracy is not available yet.
 */
export function suggestEstimate(
  estimateMin: number,
  accuracy: EstimateAccuracyResult | null | undefined,
): number | null {
  if (!accuracy || !accuracy.available || accuracy.ratio == null) return null;
  return Math.max(5, Math.round((estimateMin * accuracy.ratio) / 5) * 5);
}

// ---------------------------------------------------------------------------
// Bundle
// ---------------------------------------------------------------------------

export interface RangeMetrics {
  range: Range;
  coverage: CoverageResult;
  plan_match: PlanMatchResult;
  untracked: UntrackedResult;
  deviations: DeviationEvent[];
  /** breaks in planned time and "break ran over" (DECISIONS §25) */
  breaks: BreaksResult;
  career_share: CareerShareResult;
}

/** All range-based metrics at once (e.g. for the Today strip or a day review). */
export function computeRangeMetrics(
  range: Range,
  data: {
    intervals: readonly ActivityInterval[];
    blocks: readonly PlanBlock[];
    checkins?: readonly Checkin[];
    projects: readonly Project[];
  },
): RangeMetrics {
  return {
    range,
    coverage: trackingCoverage(range, data.intervals, data.blocks),
    plan_match: planMatch(range, data.intervals, data.blocks),
    untracked: untracked(range, data.intervals, data.blocks),
    deviations: deviationEvents(range, data.intervals, data.blocks, data.checkins ?? []),
    breaks: breaksInPlan(range, data.intervals, data.blocks),
    career_share: careerShare(range, data.intervals, data.projects),
  };
}
