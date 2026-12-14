import { describe, expect, it } from 'vitest';
import { freeSlots, validateSchedule, type ProposedBlock } from '@core/logic/schedule';
import { DEFAULT_WORKING_HOURS } from '@core/logic/workingHours';
import { IST, LON, blk, ist, lon } from './helpers';

const EXISTING = [
  blk('flex', ist('2026-12-14 09:00'), ist('2026-12-14 10:00')),
  blk('fixed', ist('2026-12-14 10:00'), ist('2026-12-14 11:00'), { kind: 'fixed' }),
  blk('prot', ist('2026-12-14 11:00'), ist('2026-12-14 12:00'), { protected: true }),
  blk('meet', ist('2026-12-14 14:00'), ist('2026-12-14 15:00'), {
    kind: 'meeting',
    protected: true,
    calendar_source: 'google',
  }),
  blk('meet2', ist('2026-12-14 14:30'), ist('2026-12-14 15:30'), { kind: 'meeting', protected: true }), // pre-existing overlap
  blk('gone', ist('2026-12-14 16:00'), ist('2026-12-14 17:00'), { superseded_by: 'x' }),
];
const newBlock = (start: string, end: string, extra: Partial<ProposedBlock> = {}): ProposedBlock => ({
  title: 'New',
  project_id: 'p_career',
  start_at: ist(start),
  end_at: ist(end),
  kind: 'flexible',
  protected: false,
  ...extra,
});

describe('validateSchedule', () => {
  it('valid create into free time', () => {
    const v = validateSchedule(EXISTING, { upserts: [newBlock('2026-12-14 12:00', '2026-12-14 13:00')] });
    expect(v.ok).toBe(true);
    expect(v.diff.created).toHaveLength(1);
    expect(v.diff.created[0]!.ref).toBe('new:0');
    expect(v.needs_preview).toBe(false);
  });
  it('superseded blocks do not count as occupying time', () => {
    expect(
      validateSchedule(EXISTING, { upserts: [newBlock('2026-12-14 16:00', '2026-12-14 17:00')] }).ok,
    ).toBe(true);
  });
  it('touching ends are fine; overlaps are rejected', () => {
    expect(
      validateSchedule(EXISTING, { upserts: [newBlock('2026-12-14 12:00', '2026-12-14 14:00')] }).ok,
    ).toBe(true);
    const v = validateSchedule(EXISTING, { upserts: [newBlock('2026-12-14 12:00', '2026-12-14 14:01')] });
    expect(v.ok).toBe(false);
    expect(v.errors).toEqual([expect.objectContaining({ code: 'OVERLAP', ref: 'new:0', other_ref: 'meet' })]);
  });
  it('pre-existing overlaps the proposal does not touch are tolerated', () => {
    expect(validateSchedule(EXISTING, { upserts: [] }).ok).toBe(true);
  });
  it('two new blocks overlapping each other are rejected', () => {
    const v = validateSchedule([], {
      upserts: [
        newBlock('2026-12-14 09:00', '2026-12-14 10:00'),
        newBlock('2026-12-14 09:30', '2026-12-14 10:30'),
      ],
    });
    expect(v.errors.map((e) => e.code)).toEqual(['OVERLAP']);
  });
  it('moving a flexible block: diff.moved with before/after', () => {
    const v = validateSchedule(EXISTING, {
      upserts: [{ ...EXISTING[0]!, start_at: ist('2026-12-14 12:00'), end_at: ist('2026-12-14 13:00') }],
    });
    expect(v.ok).toBe(true);
    expect(v.diff.moved).toHaveLength(1);
    expect(v.diff.moved[0]).toMatchObject({ id: 'flex', time_changed: true });
    expect(v.diff.moved[0]!.before.start_at).toBe(ist('2026-12-14 09:00'));
  });
  it('moving into a slot freed by another move in the same proposal is fine', () => {
    const v = validateSchedule(
      [
        blk('a', ist('2026-12-14 09:00'), ist('2026-12-14 10:00')),
        blk('b', ist('2026-12-14 10:00'), ist('2026-12-14 11:00')),
      ],
      {
        upserts: [
          { id: 'a', ...newBlock('2026-12-14 10:00', '2026-12-14 11:00') },
          { id: 'b', ...newBlock('2026-12-14 09:00', '2026-12-14 10:00') },
        ],
      },
    );
    expect(v.ok).toBe(true);
  });
  it('unchanged upserts are reported as unchanged', () => {
    const v = validateSchedule(EXISTING, { upserts: [EXISTING[1]!] });
    expect(v.ok).toBe(true);
    expect(v.diff.unchanged).toEqual(['fixed']);
  });
  it.each(['fixed', 'prot', 'meet'])('cannot move %s blocks', (id) => {
    const b = EXISTING.find((x) => x.id === id)!;
    const v = validateSchedule(EXISTING, {
      upserts: [{ ...b, start_at: ist('2026-12-14 18:00'), end_at: ist('2026-12-14 18:30') }],
    });
    expect(v.errors.map((e) => e.code)).toEqual(['LOCKED_BLOCK']);
  });
  it('cannot retitle a fixed block either', () => {
    const v = validateSchedule(EXISTING, { upserts: [{ ...EXISTING[1]!, title: 'Renamed' }] });
    expect(v.errors.map((e) => e.code)).toEqual(['LOCKED_BLOCK']);
  });
  it('cannot delete fixed/protected; can delete flexible', () => {
    const v = validateSchedule(EXISTING, { upserts: [], deletes: ['fixed', 'prot', 'flex'] });
    expect(v.errors.map((e) => [e.code, e.ref])).toEqual([
      ['LOCKED_BLOCK', 'fixed'],
      ['LOCKED_BLOCK', 'prot'],
    ]);
    expect(v.diff.deleted.map((b) => b.id)).toEqual(['flex']);
  });
  it('allowLockedChanges (direct user edit) permits moving locked blocks', () => {
    const v = validateSchedule(
      EXISTING,
      { upserts: [{ ...EXISTING[1]!, start_at: ist('2026-12-14 18:00'), end_at: ist('2026-12-14 19:00') }] },
      { allowLockedChanges: true },
    );
    expect(v.ok).toBe(true);
  });
  it('invalid range, unknown id, duplicates', () => {
    const v = validateSchedule(EXISTING, {
      upserts: [
        newBlock('2026-12-14 13:00', '2026-12-14 12:00'),
        { ...newBlock('2026-12-14 18:00', '2026-12-14 19:00'), id: 'nope' },
        { ...EXISTING[0]! },
      ],
      deletes: ['flex'],
    });
    expect(v.errors.map((e) => e.code).sort()).toEqual(['DUPLICATE', 'INVALID_RANGE', 'NOT_FOUND']);
  });
  it('bulk changes (> 3) need a preview', () => {
    const v = validateSchedule([], {
      upserts: [9, 10, 11, 12].map((h) =>
        newBlock(
          `2026-12-15 ${String(h).padStart(2, '0')}:00`,
          `2026-12-15 ${String(h).padStart(2, '0')}:45`,
        ),
      ),
    });
    expect(v.change_count).toBe(4);
    expect(v.needs_preview).toBe(true);
  });
  it('midnight-spanning block overlap detection', () => {
    const ex = [blk('late', ist('2026-12-14 23:00'), ist('2026-12-15 01:00'))];
    expect(validateSchedule(ex, { upserts: [newBlock('2026-12-15 00:30', '2026-12-15 02:00')] }).ok).toBe(
      false,
    );
    expect(validateSchedule(ex, { upserts: [newBlock('2026-12-15 01:00', '2026-12-15 02:00')] }).ok).toBe(
      true,
    );
  });
});

describe('freeSlots', () => {
  it('working window minus blocks (breaks count as busy)', () => {
    const blocks = [
      blk('a', ist('2026-12-14 09:00'), ist('2026-12-14 10:30')),
      blk('br', ist('2026-12-14 13:00'), ist('2026-12-14 14:00'), { kind: 'break' }),
      blk('sup', ist('2026-12-14 15:00'), ist('2026-12-14 16:00'), { superseded_by: 'z' }),
    ];
    const f = freeSlots('2026-12-14', IST, blocks, { workingHours: DEFAULT_WORKING_HOURS });
    expect(f).toEqual([
      { start_at: ist('2026-12-14 10:30'), end_at: ist('2026-12-14 13:00'), minutes: 150 },
      { start_at: ist('2026-12-14 14:00'), end_at: ist('2026-12-14 19:00'), minutes: 300 },
    ]);
  });
  it('notBefore and minMinutes', () => {
    const blocks = [blk('a', ist('2026-12-14 12:10'), ist('2026-12-14 19:00'))];
    const f = freeSlots('2026-12-14', IST, blocks, {
      workingHours: DEFAULT_WORKING_HOURS,
      notBefore: ist('2026-12-14 12:00'),
    });
    expect(f).toEqual([]);
    const g = freeSlots('2026-12-14', IST, blocks, {
      workingHours: DEFAULT_WORKING_HOURS,
      notBefore: ist('2026-12-14 12:00'),
      minMinutes: 5,
    });
    expect(g).toHaveLength(1);
    expect(
      freeSlots('2026-12-14', IST, [], {
        workingHours: DEFAULT_WORKING_HOURS,
        notBefore: ist('2026-12-14 20:00'),
      }),
    ).toEqual([]);
  });
  it('Sunday with working hours → none; without working hours → whole local day', () => {
    expect(freeSlots('2026-12-20', IST, [], { workingHours: DEFAULT_WORKING_HOURS })).toEqual([]);
    expect(freeSlots('2026-12-20', IST, [])[0]!.minutes).toBe(1440);
  });
  it('London DST day without working hours is 23h', () => {
    expect(freeSlots('2026-03-29', LON, [])[0]!.minutes).toBe(23 * 60);
    expect(freeSlots('2026-03-30', LON, [], { workingHours: DEFAULT_WORKING_HOURS })[0]).toMatchObject({
      start_at: lon('2026-03-30 09:00'),
      minutes: 600,
    });
  });
});
