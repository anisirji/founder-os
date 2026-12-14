/**
 * Check-in state machine (SPEC §5.2), as a pure decision function.
 *
 *   (scheduled) ──due & in working hours & not in meeting/protected/break──► pending
 *   pending ──answer──► answered          (handled by the record_checkin command)
 *   pending ──next due arrives──► missed  (new one becomes pending; period merges)
 *   pending ──user "skip"──► skipped      (handled by the skip_checkin command)
 *
 * `decideCheckins` is called on every scheduler tick. It derives everything from the rows it
 * is given, so it is restart-safe and idempotent: calling it twice with the same data (after
 * applying the first result) yields no further actions.
 */
import type {
  ActivityInterval,
  Checkin,
  CheckinSettings,
  Id,
  IsoUtc,
  PlanBlock,
  Range,
  Session,
} from './types';
import { latestDueSlotAtOrBefore, type DueSlot } from './workingHours';
import { currentBlocks, suppressionReason } from './plan';
import {
  isRecordedSource,
  mergeRanges,
  minutesInRange,
  overlapMinutes,
  sessionToProvisionalInterval,
} from './intervals';
import { MINUTE_MS, isActive, toIso, toMs } from './time';

export interface PlannedBlockSummary {
  id: Id;
  title: string;
  project_id: Id | null;
  task_id: Id | null;
  kind: PlanBlock['kind'];
  /** Minutes of this block inside the period. */
  minutes: number;
}

export interface CheckinPrefill {
  period: Range;
  period_minutes: number;
  planned_blocks: PlannedBlockSummary[];
  /** Minutes recorded by the timer (incl. a running session) inside the period. */
  timer_minutes: number;
  /** Minutes already confirmed inside the period (e.g. from an earlier correction). */
  confirmed_minutes: number;
  /** Union of timer + confirmed minutes inside the period. */
  recorded_minutes: number;
  /** period_minutes − recorded_minutes. */
  untracked_minutes: number;
  /** Untracked gaps inside the period. */
  untracked_ranges: Range[];
  evidence: { interval_ids: Id[]; block_ids: Id[] };
}

export type SuppressReason = 'meeting' | 'break' | 'protected';

export type CheckinAction =
  | { type: 'mark_missed'; checkin_id: Id }
  | {
      type: 'create_pending';
      checkin: { due_at: IsoUtc; period_start: IsoUtc; period_end: IsoUtc; status: 'pending' };
      prefill: CheckinPrefill;
      /** Pending check-ins being marked missed by this decision (their period is merged in). */
      merged_missed_ids: Id[];
    }
  | { type: 'suppress'; due_at: IsoUtc; reason: SuppressReason; block_id: Id };

export type CheckinOutcome =
  'created' | 'no_slot' | 'slot_stale' | 'slot_handled' | 'already_covered' | 'suppressed';

export interface CheckinDecision {
  actions: CheckinAction[];
  outcome: CheckinOutcome;
  slot: DueSlot | null;
}

export interface CheckinMachineInput {
  now: IsoUtc;
  settings: CheckinSettings;
  blocks: readonly PlanBlock[];
  checkins: readonly Checkin[];
  /** Activity intervals around the period (used for the pre-fill only). */
  intervals: readonly ActivityInterval[];
  /** A running/paused session is counted as provisional timer time in the pre-fill. */
  runningSession?: Session | null;
  /**
   * A slot older than this (relative to now) is considered stale and is not raised; this is
   * what stops the app from asking about yesterday 19:00 when it is opened next morning.
   * Default = cadenceMinutes.
   */
  maxLatenessMinutes?: number;
}

/**
 * Build the pre-fill for a check-in period: planned blocks, timer-recorded minutes and
 * untracked minutes. Usable on its own when the user edits the period.
 */
export function buildCheckinPrefill(
  period: Range,
  blocks: readonly PlanBlock[],
  intervals: readonly ActivityInterval[],
  runningSession: Session | null = null,
  now: IsoUtc = period.end_at,
): CheckinPrefill {
  const pS = toMs(period.start_at);
  const pE = toMs(period.end_at);
  const periodMinutes = Math.max(0, (pE - pS) / MINUTE_MS);

  const planned = currentBlocks(blocks)
    .map((b) => ({ b, minutes: overlapMinutes(b, period) }))
    .filter((x) => x.minutes > 0)
    .sort((a, b) => toMs(a.b.start_at) - toMs(b.b.start_at))
    .map(({ b, minutes }) => ({
      id: b.id,
      title: b.title,
      project_id: b.project_id,
      task_id: b.task_id ?? null,
      kind: b.kind,
      minutes,
    }));

  const all = intervals.filter(isActive).slice();
  if (runningSession && runningSession.state !== 'stopped') {
    const prov = sessionToProvisionalInterval(runningSession, now);
    if (prov) all.push(prov); // union maths below means no double counting
  }
  const inPeriod = all.filter((i) => overlapMinutes(i, period) > 0);
  const timer = inPeriod.filter((i) => i.source === 'timer');
  const confirmed = inPeriod.filter((i) => i.source === 'confirmed');
  const recorded = inPeriod.filter((i) => isRecordedSource(i.source));
  const recordedMinutes = minutesInRange(recorded, period);

  const covered = mergeRanges(
    recorded.map((i) => ({
      start_at: toIso(Math.max(toMs(i.start_at), pS)),
      end_at: toIso(Math.min(toMs(i.end_at), pE)),
    })),
  );
  const untrackedRanges: Range[] = [];
  let cur = pS;
  for (const c of covered) {
    const cs = toMs(c.start_at);
    if (cs > cur) untrackedRanges.push({ start_at: toIso(cur), end_at: toIso(cs) });
    cur = Math.max(cur, toMs(c.end_at));
  }
  if (cur < pE) untrackedRanges.push({ start_at: toIso(cur), end_at: toIso(pE) });

  return {
    period: { start_at: toIso(pS), end_at: toIso(pE) },
    period_minutes: periodMinutes,
    planned_blocks: planned,
    timer_minutes: minutesInRange(timer, period),
    confirmed_minutes: minutesInRange(confirmed, period),
    recorded_minutes: recordedMinutes,
    untracked_minutes: Math.max(0, periodMinutes - recordedMinutes),
    untracked_ranges: untrackedRanges,
    evidence: {
      interval_ids: recorded.filter((i) => !i.id.startsWith('provisional:')).map((i) => i.id),
      block_ids: planned.map((p) => p.id),
    },
  };
}

/**
 * Start of the period for a check-in due at `dueAt`:
 * max(end of the latest answered/skipped check-in ending at or before dueAt, `floor`).
 * `floor` is normally the start of the working window, so periods never span the night.
 */
export function computePeriodStart(dueAt: IsoUtc, checkins: readonly Checkin[], floor: IsoUtc): IsoUtc {
  const due = toMs(dueAt);
  let start = toMs(floor);
  for (const c of checkins) {
    if (!isActive(c)) continue;
    if (c.status !== 'answered' && c.status !== 'skipped') continue;
    const end = toMs(c.period_end);
    if (end <= due && end > start) start = end;
  }
  return toIso(start);
}

/** Decide what the scheduler should do with check-ins at `now`. */
export function decideCheckins(input: CheckinMachineInput): CheckinDecision {
  const { now, settings, blocks, intervals } = input;
  const nowMs = toMs(now);
  const checkins = input.checkins.filter(isActive);
  const actions: CheckinAction[] = [];

  // Invariant repair: at most one pending. Keep the latest by due_at.
  const pendings = checkins
    .filter((c) => c.status === 'pending')
    .sort((a, b) => toMs(a.due_at) - toMs(b.due_at) || a.id.localeCompare(b.id));
  const stalePendings = pendings.slice(0, -1);
  for (const p of stalePendings) actions.push({ type: 'mark_missed', checkin_id: p.id });
  const livePending = pendings[pendings.length - 1] ?? null;

  const slot = latestDueSlotAtOrBefore(now, settings);
  if (!slot) return { actions, outcome: 'no_slot', slot: null };
  const slotMs = toMs(slot.due_at);

  const lateness = input.maxLatenessMinutes ?? settings.cadenceMinutes;
  if (nowMs - slotMs >= lateness * MINUTE_MS) return { actions, outcome: 'slot_stale', slot };

  // Already raised (any status) at or after this slot — e.g. the slot itself or a catch-up.
  if (checkins.some((c) => toMs(c.due_at) >= slotMs)) return { actions, outcome: 'slot_handled', slot };

  const suppressor = currentBlocks(blocks).find(
    (b) => suppressionReason(b) && toMs(b.start_at) <= slotMs && slotMs < toMs(b.end_at),
  );
  if (suppressor) {
    actions.push({
      type: 'suppress',
      due_at: slot.due_at,
      reason: suppressionReason(suppressor)!,
      block_id: suppressor.id,
    });
    return { actions, outcome: 'suppressed', slot };
  }

  const periodStart = computePeriodStart(slot.due_at, checkins, slot.window.start_at);
  if (toMs(periodStart) >= slotMs) return { actions, outcome: 'already_covered', slot };

  const merged: Id[] = stalePendings.map((p) => p.id);
  if (livePending) {
    actions.push({ type: 'mark_missed', checkin_id: livePending.id });
    merged.push(livePending.id);
  }
  const period: Range = { start_at: periodStart, end_at: slot.due_at };
  actions.push({
    type: 'create_pending',
    checkin: { due_at: slot.due_at, period_start: periodStart, period_end: slot.due_at, status: 'pending' },
    prefill: buildCheckinPrefill(period, blocks, intervals, input.runningSession ?? null, slot.due_at),
    merged_missed_ids: merged,
  });
  return { actions, outcome: 'created', slot };
}
