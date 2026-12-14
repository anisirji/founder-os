import { describe, expect, it } from 'vitest';
import {
  buildCheckinPrefill,
  computePeriodStart,
  decideCheckins,
  type CheckinAction,
} from '@core/logic/checkinMachine';
import { DEFAULT_CHECKIN_SETTINGS } from '@core/logic/workingHours';
import type { CheckinSettings } from '@core/logic/types';
import { LON, blk, ck, ist, iv, lon, sess } from './helpers';

const S = DEFAULT_CHECKIN_SETTINGS;
const base = { settings: S, blocks: [], checkins: [], intervals: [] };
const created = (actions: CheckinAction[]) =>
  actions.find((a) => a.type === 'create_pending') as
    Extract<CheckinAction, { type: 'create_pending' }> | undefined;

describe('decideCheckins', () => {
  it('first slot of the day: period starts at working start', () => {
    const d = decideCheckins({ ...base, now: ist('2026-12-14 10:00') });
    expect(d.outcome).toBe('created');
    const c = created(d.actions)!;
    expect(c.checkin).toEqual({
      due_at: ist('2026-12-14 10:00'),
      period_start: ist('2026-12-14 09:00'),
      period_end: ist('2026-12-14 10:00'),
      status: 'pending',
    });
  });

  it('tick 30s late still raises the slot', () => {
    const d = decideCheckins({ ...base, now: '2026-12-14T04:30:30.000Z' });
    expect(created(d.actions)!.checkin.due_at).toBe(ist('2026-12-14 10:00'));
  });

  it('before working hours / on Sunday: nothing', () => {
    expect(decideCheckins({ ...base, now: ist('2026-12-14 09:30') }).outcome).toBe('slot_stale');
    expect(decideCheckins({ ...base, now: ist('2026-12-20 12:00') }).actions).toEqual([]);
  });

  it('no working days at all → no_slot', () => {
    const s: CheckinSettings = { cadenceMinutes: 60, workingHours: { timezone: 'Asia/Kolkata', days: {} } };
    expect(decideCheckins({ ...base, settings: s, now: ist('2026-12-14 12:00') }).outcome).toBe('no_slot');
  });

  it('is idempotent: once raised, the same slot is handled', () => {
    const checkins = [
      ck('c1', ist('2026-12-14 10:00'), ist('2026-12-14 09:00'), ist('2026-12-14 10:00'), 'pending'),
    ];
    const d = decideCheckins({ ...base, checkins, now: ist('2026-12-14 10:20') });
    expect(d.outcome).toBe('slot_handled');
    expect(d.actions).toEqual([]);
  });

  it('period = previous answered end → slot', () => {
    const checkins = [
      ck('c1', ist('2026-12-14 10:00'), ist('2026-12-14 09:00'), ist('2026-12-14 10:15'), 'answered'),
    ];
    const d = decideCheckins({ ...base, checkins, now: ist('2026-12-14 11:00') });
    expect(created(d.actions)!.checkin.period_start).toBe(ist('2026-12-14 10:15'));
  });

  it('pending + next due → old marked missed, new pending merges the period', () => {
    const checkins = [
      ck('c0', ist('2026-12-14 10:00'), ist('2026-12-14 09:00'), ist('2026-12-14 10:00'), 'answered'),
      ck('c1', ist('2026-12-14 11:00'), ist('2026-12-14 10:00'), ist('2026-12-14 11:00'), 'pending'),
    ];
    const d = decideCheckins({ ...base, checkins, now: ist('2026-12-14 12:00') });
    expect(d.actions[0]).toEqual({ type: 'mark_missed', checkin_id: 'c1' });
    const c = created(d.actions)!;
    expect(c.checkin.period_start).toBe(ist('2026-12-14 10:00'));
    expect(c.checkin.period_end).toBe(ist('2026-12-14 12:00'));
    expect(c.merged_missed_ids).toEqual(['c1']);
  });

  it('missed check-ins do not close the period (it keeps merging)', () => {
    const checkins = [
      ck('c1', ist('2026-12-14 10:00'), ist('2026-12-14 09:00'), ist('2026-12-14 10:00'), 'missed'),
      ck('c2', ist('2026-12-14 11:00'), ist('2026-12-14 09:00'), ist('2026-12-14 11:00'), 'pending'),
    ];
    const d = decideCheckins({ ...base, checkins, now: ist('2026-12-14 12:00') });
    expect(created(d.actions)!.checkin.period_start).toBe(ist('2026-12-14 09:00'));
  });

  it('skipped check-ins close the period', () => {
    const checkins = [
      ck('c1', ist('2026-12-14 10:00'), ist('2026-12-14 09:00'), ist('2026-12-14 10:00'), 'skipped'),
    ];
    const d = decideCheckins({ ...base, checkins, now: ist('2026-12-14 11:00') });
    expect(created(d.actions)!.checkin.period_start).toBe(ist('2026-12-14 10:00'));
  });

  it("yesterday's answered check-in does not stretch the period over the night", () => {
    const checkins = [
      ck('c1', ist('2026-12-14 19:00'), ist('2026-12-14 18:00'), ist('2026-12-14 19:00'), 'answered'),
    ];
    const d = decideCheckins({ ...base, checkins, now: ist('2026-12-15 10:00') });
    expect(created(d.actions)!.checkin.period_start).toBe(ist('2026-12-15 09:00'));
  });

  it('only one pending: repairs duplicates, keeps the latest', () => {
    const checkins = [
      ck('a', ist('2026-12-14 10:00'), ist('2026-12-14 09:00'), ist('2026-12-14 10:00'), 'pending'),
      ck('b', ist('2026-12-14 11:00'), ist('2026-12-14 09:00'), ist('2026-12-14 11:00'), 'pending'),
    ];
    const d = decideCheckins({ ...base, checkins, now: ist('2026-12-14 11:10') });
    expect(d.actions).toEqual([{ type: 'mark_missed', checkin_id: 'a' }]);
    expect(d.outcome).toBe('slot_handled');
  });

  it('every created decision leaves exactly one pending', () => {
    const checkins = [
      ck('a', ist('2026-12-14 10:00'), ist('2026-12-14 09:00'), ist('2026-12-14 10:00'), 'pending'),
      ck('b', ist('2026-12-14 11:00'), ist('2026-12-14 09:00'), ist('2026-12-14 11:00'), 'pending'),
    ];
    const d = decideCheckins({ ...base, checkins, now: ist('2026-12-14 12:00') });
    expect(
      d.actions
        .filter((a) => a.type === 'mark_missed')
        .map((a) => (a as { checkin_id: string }).checkin_id)
        .sort(),
    ).toEqual(['a', 'b']);
    expect(created(d.actions)!.merged_missed_ids.sort()).toEqual(['a', 'b']);
  });

  it.each([
    ['meeting', blk('m', ist('2026-12-14 10:30'), ist('2026-12-14 11:30'), { kind: 'meeting' })],
    ['break', blk('br', ist('2026-12-14 10:45'), ist('2026-12-14 11:15'), { kind: 'break' })],
    ['protected', blk('pr', ist('2026-12-14 11:00'), ist('2026-12-14 12:00'), { protected: true })],
  ] as const)('suppressed during %s blocks', (reason, block) => {
    const d = decideCheckins({ ...base, blocks: [block], now: ist('2026-12-14 11:00') });
    expect(d.outcome).toBe('suppressed');
    expect(d.actions).toEqual([
      { type: 'suppress', due_at: ist('2026-12-14 11:00'), reason, block_id: block.id },
    ]);
  });

  it('a meeting that ends exactly at the slot does not suppress it', () => {
    const d = decideCheckins({
      ...base,
      blocks: [blk('m', ist('2026-12-14 10:00'), ist('2026-12-14 11:00'), { kind: 'meeting' })],
      now: ist('2026-12-14 11:00'),
    });
    expect(d.outcome).toBe('created');
  });

  it('superseded or deleted suppressing blocks are ignored', () => {
    const blocks = [
      blk('m', ist('2026-12-14 10:30'), ist('2026-12-14 11:30'), { kind: 'meeting', superseded_by: 'm2' }),
      blk('m3', ist('2026-12-14 10:30'), ist('2026-12-14 11:30'), {
        kind: 'meeting',
        deleted_at: '2026-12-14T00:00:00Z',
      }),
    ];
    expect(decideCheckins({ ...base, blocks, now: ist('2026-12-14 11:00') }).outcome).toBe('created');
  });

  it('suppression keeps an existing pending pending', () => {
    const checkins = [
      ck('c1', ist('2026-12-14 10:00'), ist('2026-12-14 09:00'), ist('2026-12-14 10:00'), 'pending'),
    ];
    const d = decideCheckins({
      ...base,
      checkins,
      blocks: [blk('m', ist('2026-12-14 10:30'), ist('2026-12-14 11:30'), { kind: 'meeting' })],
      now: ist('2026-12-14 11:00'),
    });
    expect(d.actions.some((a) => a.type === 'mark_missed')).toBe(false);
  });

  it('a catch-up check-in raised after the slot counts as handling it', () => {
    const checkins = [
      ck('cu', ist('2026-12-14 14:37'), ist('2026-12-14 12:00'), ist('2026-12-14 14:37'), 'pending'),
    ];
    expect(decideCheckins({ ...base, checkins, now: ist('2026-12-14 14:38') }).outcome).toBe('slot_handled');
  });

  it('already covered when an answer reaches past the slot', () => {
    const checkins = [
      ck('c', ist('2026-12-14 10:00'), ist('2026-12-14 09:00'), ist('2026-12-14 11:00'), 'answered'),
    ];
    // due_at 10:00 < 11:00 slot, but period already reaches 11:00 → nothing to ask
    // (computePeriodStart only uses periods ending at or before the slot, so == slot counts)
    expect(decideCheckins({ ...base, checkins, now: ist('2026-12-14 11:00') }).outcome).toBe(
      'already_covered',
    );
  });

  it('stale slot (app opened long after) is not raised', () => {
    expect(decideCheckins({ ...base, now: ist('2026-12-14 20:30') }).outcome).toBe('slot_stale');
    expect(decideCheckins({ ...base, now: ist('2026-12-14 20:30'), maxLatenessMinutes: 120 }).outcome).toBe(
      'created',
    );
  });

  it('London BST working day', () => {
    const s: CheckinSettings = { ...S, workingHours: { ...S.workingHours, timezone: LON } };
    const d = decideCheckins({ ...base, settings: s, now: lon('2026-07-06 10:00') });
    expect(created(d.actions)!.checkin.due_at).toBe('2026-07-06T09:00:00.000Z');
    expect(created(d.actions)!.checkin.period_start).toBe('2026-07-06T08:00:00.000Z');
  });

  it('pre-fill: planned blocks, timer minutes and untracked minutes', () => {
    const blocks = [blk('b1', ist('2026-12-14 09:00'), ist('2026-12-14 10:30'), { title: 'Interview prep' })];
    const intervals = [iv('t1', ist('2026-12-14 09:10'), ist('2026-12-14 09:45'), { source: 'timer' })];
    const d = decideCheckins({ ...base, blocks, intervals, now: ist('2026-12-14 10:00') });
    const p = created(d.actions)!.prefill;
    expect(p.planned_blocks).toEqual([
      {
        id: 'b1',
        title: 'Interview prep',
        project_id: 'p_career',
        task_id: null,
        kind: 'flexible',
        minutes: 60,
      },
    ]);
    expect(p.timer_minutes).toBe(35);
    expect(p.recorded_minutes).toBe(35);
    expect(p.untracked_minutes).toBe(25);
    expect(p.untracked_ranges).toEqual([
      { start_at: ist('2026-12-14 09:00'), end_at: ist('2026-12-14 09:10') },
      { start_at: ist('2026-12-14 09:45'), end_at: ist('2026-12-14 10:00') },
    ]);
    expect(p.evidence).toEqual({ interval_ids: ['t1'], block_ids: ['b1'] });
  });
});

describe('buildCheckinPrefill', () => {
  const period = { start_at: ist('2026-12-14 09:00'), end_at: ist('2026-12-14 10:00') };
  it('empty data → all untracked', () => {
    const p = buildCheckinPrefill(period, [], []);
    expect(p).toMatchObject({
      period_minutes: 60,
      timer_minutes: 0,
      recorded_minutes: 0,
      untracked_minutes: 60,
      planned_blocks: [],
    });
  });
  it('running session counted as provisional timer time', () => {
    const p = buildCheckinPrefill(period, [], [], sess('s', ist('2026-12-14 09:20'), null), period.end_at);
    expect(p.timer_minutes).toBe(40);
    expect(p.evidence.interval_ids).toEqual([]);
  });
  it('confirmed + timer union; suggested/unknown are not recorded', () => {
    const p = buildCheckinPrefill(
      period,
      [],
      [
        iv('a', ist('2026-12-14 09:00'), ist('2026-12-14 09:30'), { source: 'timer' }),
        iv('b', ist('2026-12-14 09:20'), ist('2026-12-14 09:40'), { source: 'confirmed' }),
        iv('c', ist('2026-12-14 09:40'), ist('2026-12-14 10:00'), { source: 'unknown' }),
      ],
    );
    expect(p.recorded_minutes).toBe(40);
    expect(p.timer_minutes).toBe(30);
    expect(p.confirmed_minutes).toBe(20);
    expect(p.untracked_minutes).toBe(20);
  });
  it('midnight-spanning interval clipped to the period', () => {
    const per = { start_at: ist('2026-12-14 23:30'), end_at: ist('2026-12-15 00:30') };
    const p = buildCheckinPrefill(per, [], [iv('a', ist('2026-12-14 22:00'), ist('2026-12-15 00:10'))]);
    expect(p.recorded_minutes).toBe(40);
  });
});

describe('computePeriodStart', () => {
  it('ignores answers ending after the due time and deleted rows', () => {
    const cs = [
      ck('a', ist('2026-12-14 10:00'), ist('2026-12-14 09:00'), ist('2026-12-14 10:00'), 'answered'),
      ck('b', ist('2026-12-14 12:00'), ist('2026-12-14 10:00'), ist('2026-12-14 12:00'), 'answered'),
      ck('c', ist('2026-12-14 10:30'), ist('2026-12-14 10:00'), ist('2026-12-14 10:30'), 'answered', {
        deleted_at: 'x',
      }),
    ];
    expect(computePeriodStart(ist('2026-12-14 11:00'), cs, ist('2026-12-14 09:00'))).toBe(
      ist('2026-12-14 10:00'),
    );
  });
});
