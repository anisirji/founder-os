/**
 * Sleep / crash reconciliation (SPEC §5.3).
 *
 * On `resume` or app launch the caller passes the last known alive moment (the `suspend` time
 * if powerMonitor reported one, else the last session heartbeat / app heartbeat) and the
 * resume time. The result:
 *  1. stops any running/paused session at the alive moment (never earlier than its start),
 *  2. computes the gap [alive, resume),
 *  3. marks untracked parts of the gap as `unknown` intervals (only inside working hours when
 *     working hours are given — nights and days off are not "unknown work"),
 *  4. creates ONE catch-up check-in covering the gap (merging any pending check-in's period),
 *     marking the old pending one missed so there is still only one pending.
 */
import type { ActivityInterval, Checkin, Id, IsoUtc, Range, Session, WorkingHours, PlanBlock } from './types';
import { isRecordedSource, subtractRanges } from './intervals';
import { buildCheckinPrefill, type CheckinPrefill } from './checkinMachine';
import { workingWindowsBetween } from './workingHours';
import { MINUTE_MS, isActive, toIso, toMs } from './time';

export interface ReconcileInput {
  resumedAt: IsoUtc;
  /** powerMonitor 'suspend' time, if known. Preferred over the heartbeat. */
  suspendedAt?: IsoUtc | null;
  /** Last heartbeat written (every 60 s while a session runs / the app is alive). */
  lastHeartbeatAt?: IsoUtc | null;
  runningSession?: Session | null;
  intervals: readonly ActivityInterval[];
  checkins: readonly Checkin[];
  blocks?: readonly PlanBlock[];
  /** When given, unknown time and the catch-up period are limited to working hours. */
  workingHours?: WorkingHours | null;
  /** Gaps shorter than this produce no catch-up (default 5 minutes). */
  minGapMinutes?: number;
  /** Id factory for new unknown intervals. Default deterministic `unknown:<start>`. */
  makeId?: (start: IsoUtc) => Id;
}

export type ReconcileAction =
  | { type: 'stop_session'; session_id: Id; ended_at: IsoUtc }
  | { type: 'mark_missed'; checkin_id: Id }
  | { type: 'insert_unknown'; interval: ActivityInterval }
  | {
      type: 'create_catchup_checkin';
      checkin: { due_at: IsoUtc; period_start: IsoUtc; period_end: IsoUtc; status: 'pending' };
      prefill: CheckinPrefill;
      merged_missed_ids: Id[];
    };

export interface ReconcileResult {
  actions: ReconcileAction[];
  /** The raw gap [alive, resume) or null when there is nothing to reconcile. */
  gap: Range | null;
  gap_minutes: number;
  /** Parts of the gap counted as unknown (after working-hours clipping and recorded time). */
  unknown_ranges: Range[];
  warnings: string[];
}

export function reconcileAfterGap(input: ReconcileInput): ReconcileResult {
  const warnings: string[] = [];
  const actions: ReconcileAction[] = [];
  const resume = toMs(input.resumedAt);
  const aliveIso = input.suspendedAt ?? input.lastHeartbeatAt ?? null;
  const session =
    input.runningSession && input.runningSession.state !== 'stopped' ? input.runningSession : null;

  if (!aliveIso) {
    if (session) warnings.push('No suspend time or heartbeat known; running session left untouched.');
    return { actions, gap: null, gap_minutes: 0, unknown_ranges: [], warnings };
  }

  let alive = Math.min(toMs(aliveIso), resume);
  if (toMs(aliveIso) > resume) warnings.push('Suspend/heartbeat is after resume; clamped to resume.');

  if (session) {
    const end = Math.max(alive, toMs(session.started_at));
    actions.push({ type: 'stop_session', session_id: session.id, ended_at: toIso(end) });
    // Time between the alive moment and the session start (if the session began "after"
    // the heartbeat) is not part of the gap.
    alive = Math.max(alive, Math.min(end, resume));
  }

  const gapMinutes = (resume - alive) / MINUTE_MS;
  const minGap = input.minGapMinutes ?? 5;
  if (gapMinutes < minGap) {
    return {
      actions,
      gap: gapMinutes > 0 ? { start_at: toIso(alive), end_at: toIso(resume) } : null,
      gap_minutes: Math.max(0, gapMinutes),
      unknown_ranges: [],
      warnings,
    };
  }
  const gap: Range = { start_at: toIso(alive), end_at: toIso(resume) };

  const relevant: Range[] = input.workingHours
    ? workingWindowsBetween(gap.start_at, gap.end_at, input.workingHours)
    : [gap];

  const recorded = input.intervals.filter(
    (i) => isActive(i) && (isRecordedSource(i.source) || i.source === 'unknown'),
  );
  const unknownRanges = subtractRanges(relevant, recorded);
  const makeId = input.makeId ?? ((start: IsoUtc) => `unknown:${start}`);
  for (const r of unknownRanges) {
    actions.push({
      type: 'insert_unknown',
      interval: {
        id: makeId(r.start_at),
        start_at: r.start_at,
        end_at: r.end_at,
        project_id: null,
        task_id: null,
        label: 'Unknown (app asleep or closed)',
        source: 'unknown',
        is_work: false,
        checkin_id: null,
        session_id: null,
      },
    });
  }

  if (relevant.length === 0) {
    // Gap entirely outside working hours: nothing to ask about.
    return { actions, gap, gap_minutes: gapMinutes, unknown_ranges: unknownRanges, warnings };
  }

  const pendings = input.checkins.filter((c) => isActive(c) && c.status === 'pending');
  let periodStart = toMs(relevant[0]!.start_at);
  const periodEnd = toMs(relevant[relevant.length - 1]!.end_at);
  for (const p of pendings) {
    actions.push({ type: 'mark_missed', checkin_id: p.id });
    periodStart = Math.min(periodStart, toMs(p.period_start));
  }
  const period: Range = { start_at: toIso(periodStart), end_at: toIso(periodEnd) };
  const prefillIntervals = [
    ...input.intervals,
    ...actions.flatMap((a) => (a.type === 'insert_unknown' ? [a.interval] : [])),
  ];
  actions.push({
    type: 'create_catchup_checkin',
    checkin: {
      due_at: toIso(resume),
      period_start: period.start_at,
      period_end: period.end_at,
      status: 'pending',
    },
    prefill: buildCheckinPrefill(period, input.blocks ?? [], prefillIntervals, null, toIso(resume)),
    merged_missed_ids: pendings.map((p) => p.id),
  });

  return { actions, gap, gap_minutes: gapMinutes, unknown_ranges: unknownRanges, warnings };
}
