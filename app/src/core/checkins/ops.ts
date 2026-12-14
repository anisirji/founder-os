import { and, eq, gte, isNull, or } from 'drizzle-orm';
import {
  buildCheckinPrefill,
  decideCheckins,
  intersectRanges,
  reconcileAfterGap,
  subtractRanges,
  type CheckinPrefill,
  type Range,
} from '../logic';
import type { Ctx } from '../bus/types';
import type { Db } from '../db/client';
import { newId } from '../db/ids';
import { checkins } from '../db/schema';
import {
  blocksOverlapping,
  checkinSettingsFromPrefs,
  intervalsOverlapping,
  toLogicBlock,
  toLogicCheckin,
  toLogicInterval,
  toLogicSession,
  workingHoursFromPrefs,
} from '../activity/rows';
import { recordInterval } from '../activity/record';
import { activeSession, provisionalInterval, stopSessionAt } from '../sessions/ops';

export type CheckinRow = typeof checkins.$inferSelect;

const DAY = 86_400_000;

export function pendingCheckin(db: Db): CheckinRow | null {
  return (
    db
      .select()
      .from(checkins)
      .where(and(isNull(checkins.deletedAt), eq(checkins.status, 'pending')))
      .orderBy(checkins.dueAt)
      .all()
      .at(-1) ?? null
  );
}

/** Pending check-ins plus every check-in of the last 3 days (enough for period starts and slot handling). */
function recentCheckins(db: Db, now: Date): CheckinRow[] {
  const since = new Date(now.getTime() - 3 * DAY).toISOString();
  return db
    .select()
    .from(checkins)
    .where(
      and(isNull(checkins.deletedAt), or(eq(checkins.status, 'pending'), gte(checkins.periodEnd, since))),
    )
    .all();
}

/** Stored intervals plus the live part of a running timer, as logic rows. */
function intervalsWithLive(db: Db, from: string, to: string, now: Date) {
  const rows = intervalsOverlapping(db, from, to).map(toLogicInterval);
  const live = provisionalInterval(db, activeSession(db), now);
  if (live) rows.push(live);
  return rows;
}

/** Pre-fill for a period (SPEC §5.2): planned blocks, timer/confirmed minutes, untracked minutes. */
export function prefillFor(db: Db, period: Range, now: Date): CheckinPrefill {
  const blocks = blocksOverlapping(db, period.start_at, period.end_at).map(toLogicBlock);
  const intervals = intervalsWithLive(db, period.start_at, period.end_at, now);
  return buildCheckinPrefill(period, blocks, intervals, null, now.toISOString());
}

export interface TickResult {
  outcome: string;
  createdCheckinId: string | null;
  missedIds: string[];
  suppressed: { dueAt: string; reason: string; blockId: string } | null;
}

/**
 * One scheduler tick of the check-in state machine; every decision is recomputed from the DB.
 * `notBefore` (the app's first run) keeps a fresh install from asking about a slot before it existed.
 */
export function runCheckinTick(ctx: Ctx, opts: { notBefore?: string | undefined } = {}): TickResult {
  const now = ctx.now;
  const settings = checkinSettingsFromPrefs(ctx.db);
  const from = new Date(now.getTime() - 2 * DAY).toISOString();
  const to = new Date(now.getTime() + 3600_000).toISOString();
  const decision = decideCheckins({
    now: ctx.nowIso,
    settings,
    blocks: blocksOverlapping(ctx.db, from, to).map(toLogicBlock),
    checkins: recentCheckins(ctx.db, now).map(toLogicCheckin),
    intervals: intervalsWithLive(ctx.db, from, ctx.nowIso, now),
    runningSession: null,
  });
  const res: TickResult = {
    outcome: decision.outcome,
    createdCheckinId: null,
    missedIds: [],
    suppressed: null,
  };
  const beforeFirstRun =
    !!opts.notBefore && !!decision.slot && Date.parse(decision.slot.due_at) < Date.parse(opts.notBefore);
  if (beforeFirstRun && decision.outcome === 'created') res.outcome = 'before_first_run';
  for (const a of decision.actions) {
    if (a.type === 'mark_missed') {
      if (beforeFirstRun && decision.outcome === 'created' && a === decision.actions.at(-2)) continue;
      ctx.update(checkins, a.checkin_id, { status: 'missed' });
      res.missedIds.push(a.checkin_id);
    } else if (a.type === 'create_pending') {
      if (beforeFirstRun) continue;
      const row = ctx.insert(checkins, {
        dueAt: a.checkin.due_at,
        periodStart: a.checkin.period_start,
        periodEnd: a.checkin.period_end,
        status: 'pending',
      });
      res.createdCheckinId = row.id;
    } else {
      res.suppressed = { dueAt: a.due_at, reason: a.reason, blockId: a.block_id };
    }
  }
  return res;
}

export interface ReconcileOutcome {
  gapMinutes: number;
  stoppedSessionId: string | null;
  catchUpCheckinId: string | null;
  missedIds: string[];
  unknownMinutes: number;
  warnings: string[];
}

/**
 * Sleep / crash / app-closed reconciliation (SPEC §5.3) via `reconcileAfterGap`. A gap shorter than
 * `minGapMinutes` keeps a running timer running (a quick relaunch or a short sleep is not a stop).
 */
export function runReconcile(
  ctx: Ctx,
  input: {
    resumedAt: string;
    suspendedAt?: string | null;
    lastHeartbeatAt?: string | null;
    minGapMinutes: number;
  },
): ReconcileOutcome {
  const alive = input.suspendedAt ?? input.lastHeartbeatAt ?? input.resumedAt;
  const from = new Date(Math.min(Date.parse(alive), Date.parse(input.resumedAt)) - DAY).toISOString();
  const session = activeSession(ctx.db);
  const result = reconcileAfterGap({
    resumedAt: input.resumedAt,
    suspendedAt: input.suspendedAt ?? null,
    lastHeartbeatAt: input.lastHeartbeatAt ?? null,
    runningSession: session ? toLogicSession(session) : null,
    intervals: intervalsOverlapping(ctx.db, from, input.resumedAt).map(toLogicInterval),
    checkins: recentCheckins(ctx.db, new Date(input.resumedAt)).map(toLogicCheckin),
    blocks: blocksOverlapping(ctx.db, from, input.resumedAt).map(toLogicBlock),
    workingHours: workingHoursFromPrefs(ctx.db),
    minGapMinutes: input.minGapMinutes,
    makeId: () => newId(ctx.now.getTime()),
  });
  const out: ReconcileOutcome = {
    gapMinutes: Math.round(result.gap_minutes),
    stoppedSessionId: null,
    catchUpCheckinId: null,
    missedIds: [],
    unknownMinutes: Math.round(
      result.unknown_ranges.reduce((m, r) => m + (Date.parse(r.end_at) - Date.parse(r.start_at)) / 60_000, 0),
    ),
    warnings: result.warnings,
  };
  const shortGap = result.gap_minutes < input.minGapMinutes;
  for (const a of result.actions) {
    if (a.type === 'stop_session') {
      if (shortGap || !session) continue;
      stopSessionAt(ctx, session, a.ended_at);
      out.stoppedSessionId = session.id;
    } else if (a.type === 'insert_unknown') {
      recordInterval(ctx, { ...a.interval, id: undefined });
    } else if (a.type === 'mark_missed') {
      ctx.update(checkins, a.checkin_id, { status: 'missed' });
      out.missedIds.push(a.checkin_id);
    } else {
      const row = ctx.insert(checkins, {
        dueAt: a.checkin.due_at,
        periodStart: a.checkin.period_start,
        periodEnd: a.checkin.period_end,
        status: 'pending',
        catchUp: true,
      });
      out.catchUpCheckinId = row.id;
    }
  }
  return out;
}

/** Untracked parts of the period that fall inside planned work blocks, one range per block piece. */
export function plannedUntracked(
  db: Db,
  period: Range,
  untracked: Range[],
): { range: Range; block: ReturnType<typeof toLogicBlock> }[] {
  const blocks = blocksOverlapping(db, period.start_at, period.end_at)
    .map(toLogicBlock)
    .filter((b) => b.kind !== 'break')
    .sort((a, b) => a.start_at.localeCompare(b.start_at));
  const out: { range: Range; block: (typeof blocks)[number] }[] = [];
  let remaining = untracked;
  for (const b of blocks) {
    const hit = intersectRanges(remaining, [{ start_at: b.start_at, end_at: b.end_at }]);
    for (const r of hit) out.push({ range: r, block: b });
    remaining = subtractRanges(remaining, [{ start_at: b.start_at, end_at: b.end_at }]);
  }
  return out;
}
