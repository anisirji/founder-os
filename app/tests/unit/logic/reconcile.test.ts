import { describe, expect, it } from 'vitest';
import { reconcileAfterGap, type ReconcileAction } from '@core/logic/reconcile';
import { decideCheckins } from '@core/logic/checkinMachine';
import { DEFAULT_CHECKIN_SETTINGS, DEFAULT_WORKING_HOURS } from '@core/logic/workingHours';
import { LON, blk, ck, ist, iv, lon, sess } from './helpers';

const of = <T extends ReconcileAction['type']>(a: ReconcileAction[], t: T) =>
  a.filter((x) => x.type === t) as Extract<ReconcileAction, { type: T }>[];

describe('reconcileAfterGap', () => {
  it('sleep 2h with a running session: stop at suspend, unknown gap, one catch-up', () => {
    const r = reconcileAfterGap({
      suspendedAt: ist('2026-12-14 11:00'),
      lastHeartbeatAt: ist('2026-12-14 10:59'),
      resumedAt: ist('2026-12-14 13:00'),
      runningSession: sess('s1', ist('2026-12-14 10:00'), null),
      intervals: [],
      checkins: [],
      workingHours: DEFAULT_WORKING_HOURS,
    });
    expect(of(r.actions, 'stop_session')).toEqual([
      { type: 'stop_session', session_id: 's1', ended_at: ist('2026-12-14 11:00') },
    ]);
    expect(r.gap_minutes).toBe(120);
    expect(
      of(r.actions, 'insert_unknown').map((a) => [a.interval.start_at, a.interval.end_at, a.interval.source]),
    ).toEqual([[ist('2026-12-14 11:00'), ist('2026-12-14 13:00'), 'unknown']]);
    const cu = of(r.actions, 'create_catchup_checkin');
    expect(cu).toHaveLength(1);
    expect(cu[0]!.checkin).toEqual({
      due_at: ist('2026-12-14 13:00'),
      period_start: ist('2026-12-14 11:00'),
      period_end: ist('2026-12-14 13:00'),
      status: 'pending',
    });
    expect(cu[0]!.prefill.untracked_minutes).toBe(120);
  });

  it('crash: no suspend event → uses last heartbeat', () => {
    const r = reconcileAfterGap({
      lastHeartbeatAt: ist('2026-12-14 11:17'),
      resumedAt: ist('2026-12-14 11:40'),
      runningSession: sess('s1', ist('2026-12-14 10:00'), null),
      intervals: [],
      checkins: [],
    });
    expect(of(r.actions, 'stop_session')[0]!.ended_at).toBe(ist('2026-12-14 11:17'));
    expect(r.gap_minutes).toBe(23);
  });

  it('paused session is stopped too; stop never precedes start', () => {
    const r = reconcileAfterGap({
      lastHeartbeatAt: ist('2026-12-14 09:00'),
      resumedAt: ist('2026-12-14 11:00'),
      runningSession: sess('s1', ist('2026-12-14 09:30'), null, { state: 'paused' }),
      intervals: [],
      checkins: [],
    });
    expect(of(r.actions, 'stop_session')[0]!.ended_at).toBe(ist('2026-12-14 09:30'));
    expect(r.gap).toEqual({ start_at: ist('2026-12-14 09:30'), end_at: ist('2026-12-14 11:00') });
  });

  it('short gaps produce no catch-up', () => {
    const r = reconcileAfterGap({
      suspendedAt: ist('2026-12-14 11:00'),
      resumedAt: ist('2026-12-14 11:03'),
      intervals: [],
      checkins: [],
    });
    expect(r.actions).toEqual([]);
  });

  it('no alive information → nothing, with a warning if a session runs', () => {
    const r = reconcileAfterGap({
      resumedAt: ist('2026-12-14 11:00'),
      runningSession: sess('s', ist('2026-12-14 10:00'), null),
      intervals: [],
      checkins: [],
    });
    expect(r.actions).toEqual([]);
    expect(r.warnings).toHaveLength(1);
  });

  it('overnight sleep: unknown only inside working hours, one catch-up spanning both windows', () => {
    const r = reconcileAfterGap({
      suspendedAt: ist('2026-12-14 18:00'),
      resumedAt: ist('2026-12-15 10:30'),
      intervals: [],
      checkins: [],
      workingHours: DEFAULT_WORKING_HOURS,
    });
    expect(r.unknown_ranges).toEqual([
      { start_at: ist('2026-12-14 18:00'), end_at: ist('2026-12-14 19:00') },
      { start_at: ist('2026-12-15 09:00'), end_at: ist('2026-12-15 10:30') },
    ]);
    const cu = of(r.actions, 'create_catchup_checkin');
    expect(cu).toHaveLength(1);
    expect(cu[0]!.checkin.period_start).toBe(ist('2026-12-14 18:00'));
    expect(cu[0]!.checkin.period_end).toBe(ist('2026-12-15 10:30'));
  });

  it('gap entirely outside working hours: no catch-up, session still stopped', () => {
    const r = reconcileAfterGap({
      suspendedAt: ist('2026-12-14 20:00'),
      resumedAt: ist('2026-12-15 08:00'),
      runningSession: sess('s', ist('2026-12-14 19:30'), null),
      intervals: [],
      checkins: [],
      workingHours: DEFAULT_WORKING_HOURS,
    });
    expect(r.actions.map((a) => a.type)).toEqual(['stop_session']);
  });

  it('existing recorded time inside the gap is not marked unknown', () => {
    const r = reconcileAfterGap({
      suspendedAt: ist('2026-12-14 11:00'),
      resumedAt: ist('2026-12-14 13:00'),
      intervals: [iv('phone', ist('2026-12-14 11:30'), ist('2026-12-14 12:00'))],
      checkins: [],
    });
    expect(r.unknown_ranges).toEqual([
      { start_at: ist('2026-12-14 11:00'), end_at: ist('2026-12-14 11:30') },
      { start_at: ist('2026-12-14 12:00'), end_at: ist('2026-12-14 13:00') },
    ]);
    expect(of(r.actions, 'create_catchup_checkin')[0]!.prefill.recorded_minutes).toBe(30);
  });

  it('merges a pending check-in and marks it missed (still one pending)', () => {
    const r = reconcileAfterGap({
      suspendedAt: ist('2026-12-14 11:10'),
      resumedAt: ist('2026-12-14 13:00'),
      intervals: [],
      checkins: [
        ck('p', ist('2026-12-14 11:00'), ist('2026-12-14 10:00'), ist('2026-12-14 11:00'), 'pending'),
      ],
      blocks: [blk('b', ist('2026-12-14 10:00'), ist('2026-12-14 12:00'))],
    });
    expect(of(r.actions, 'mark_missed')).toEqual([{ type: 'mark_missed', checkin_id: 'p' }]);
    const cu = of(r.actions, 'create_catchup_checkin')[0]!;
    expect(cu.checkin.period_start).toBe(ist('2026-12-14 10:00'));
    expect(cu.merged_missed_ids).toEqual(['p']);
    expect(cu.prefill.planned_blocks.map((b) => b.id)).toEqual(['b']);
  });

  it('deterministic and custom ids for unknown intervals', () => {
    const input = {
      suspendedAt: ist('2026-12-14 11:00'),
      resumedAt: ist('2026-12-14 12:00'),
      intervals: [],
      checkins: [],
    };
    expect(of(reconcileAfterGap(input).actions, 'insert_unknown')[0]!.interval.id).toBe(
      `unknown:${ist('2026-12-14 11:00')}`,
    );
    expect(
      of(reconcileAfterGap({ ...input, makeId: () => 'U1' }).actions, 'insert_unknown')[0]!.interval.id,
    ).toBe('U1');
  });

  it('suspend after resume is clamped', () => {
    const r = reconcileAfterGap({
      suspendedAt: ist('2026-12-14 12:00'),
      resumedAt: ist('2026-12-14 11:00'),
      intervals: [],
      checkins: [],
    });
    expect(r.actions).toEqual([]);
    expect(r.warnings.length).toBe(1);
  });

  it('London: gap over the autumn DST change counts real elapsed minutes', () => {
    const r = reconcileAfterGap({
      suspendedAt: lon('2026-10-25 00:30'),
      resumedAt: lon('2026-10-25 02:30'),
      intervals: [],
      checkins: [],
    });
    expect(r.gap_minutes).toBe(180);
    void LON;
  });

  it('after reconcile, the hourly machine does not immediately replace the catch-up', () => {
    const r = reconcileAfterGap({
      suspendedAt: ist('2026-12-14 11:00'),
      resumedAt: ist('2026-12-14 13:10'),
      intervals: [],
      checkins: [],
    });
    const cu = of(r.actions, 'create_catchup_checkin')[0]!;
    const d = decideCheckins({
      now: ist('2026-12-14 13:11'),
      settings: DEFAULT_CHECKIN_SETTINGS,
      blocks: [],
      intervals: [],
      checkins: [{ id: 'cu', ...cu.checkin }],
    });
    expect(d.outcome).toBe('slot_handled');
  });
});
