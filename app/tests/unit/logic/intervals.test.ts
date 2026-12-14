import { describe, expect, it } from 'vitest';
import {
  applyIntervalWrites,
  clipToRange,
  findRecordedOverlaps,
  insertInterval,
  intersectRanges,
  mergeAdjacentIntervals,
  mergeRanges,
  minutesInRange,
  sessionMinutes,
  sessionToProvisionalInterval,
  subtractRanges,
} from '@core/logic/intervals';
import { ist, iv, lon, sess } from './helpers';

const R = (s: string, e: string) => ({ start_at: ist(s), end_at: ist(e) });

describe('range helpers', () => {
  it('mergeRanges merges overlapping and touching, drops empty', () => {
    const out = mergeRanges([
      R('2026-12-14 10:00', '2026-12-14 11:00'),
      R('2026-12-14 09:00', '2026-12-14 10:00'),
      R('2026-12-14 12:00', '2026-12-14 12:00'),
      R('2026-12-14 10:30', '2026-12-14 11:30'),
    ]);
    expect(out).toEqual([R('2026-12-14 09:00', '2026-12-14 11:30')]);
  });
  it('mergeRanges of empty input is empty', () => {
    expect(mergeRanges([])).toEqual([]);
  });
  it('subtractRanges cuts holes', () => {
    const out = subtractRanges(
      [R('2026-12-14 09:00', '2026-12-14 12:00')],
      [R('2026-12-14 10:00', '2026-12-14 10:30'), R('2026-12-14 11:30', '2026-12-14 13:00')],
    );
    expect(out).toEqual([
      R('2026-12-14 09:00', '2026-12-14 10:00'),
      R('2026-12-14 10:30', '2026-12-14 11:30'),
    ]);
  });
  it('subtractRanges with nothing to subtract returns the base', () => {
    expect(subtractRanges([R('2026-12-14 09:00', '2026-12-14 10:00')], [])).toEqual([
      R('2026-12-14 09:00', '2026-12-14 10:00'),
    ]);
  });
  it('intersectRanges', () => {
    const out = intersectRanges(
      [R('2026-12-14 09:00', '2026-12-14 11:00'), R('2026-12-14 12:00', '2026-12-14 13:00')],
      [R('2026-12-14 10:00', '2026-12-14 12:30')],
    );
    expect(out).toEqual([
      R('2026-12-14 10:00', '2026-12-14 11:00'),
      R('2026-12-14 12:00', '2026-12-14 12:30'),
    ]);
  });
  it('clipToRange clips and returns null when disjoint/touching', () => {
    const i = iv('a', ist('2026-12-14 23:00'), ist('2026-12-15 01:00'));
    const day = R('2026-12-14 00:00', '2026-12-15 00:00');
    expect(clipToRange(i, day)?.end_at).toBe(ist('2026-12-15 00:00'));
    expect(clipToRange(iv('b', ist('2026-12-15 00:00'), ist('2026-12-15 01:00')), day)).toBeNull();
  });
  it('minutesInRange: union, midnight-spanning interval split across two days', () => {
    const i = iv('a', ist('2026-12-14 23:00'), ist('2026-12-15 01:30'));
    expect(minutesInRange([i], R('2026-12-14 00:00', '2026-12-15 00:00'))).toBe(60);
    expect(minutesInRange([i], R('2026-12-15 00:00', '2026-12-16 00:00'))).toBe(90);
    // overlapping inputs are not double counted
    expect(minutesInRange([i, i], R('2026-12-14 00:00', '2026-12-16 00:00'))).toBe(150);
    expect(minutesInRange([], R('2026-12-14 00:00', '2026-12-16 00:00'))).toBe(0);
  });
  it('minutesInRange over the London spring-forward night counts real minutes', () => {
    const i = iv('a', lon('2026-03-29 00:30'), lon('2026-03-29 03:30'));
    expect(minutesInRange([i], { start_at: lon('2026-03-29 00:00'), end_at: lon('2026-03-30 00:00') })).toBe(
      120,
    );
  });
});

describe('insertInterval (overlap invariant)', () => {
  const base = [iv('old', ist('2026-12-14 09:00'), ist('2026-12-14 11:00'), { source: 'timer' })];

  it('no overlap → plain insert, no trims', () => {
    const r = insertInterval(base, iv('new', ist('2026-12-14 11:00'), ist('2026-12-14 12:00')));
    expect(r.writes).toEqual([{ op: 'insert', interval: expect.objectContaining({ id: 'new' }) }]);
    expect(r.trims).toEqual([]);
    expect(r.intervals.map((i) => i.id)).toEqual(['old', 'new']);
  });

  it('into empty data', () => {
    const r = insertInterval([], iv('new', ist('2026-12-14 11:00'), ist('2026-12-14 12:00')));
    expect(r.intervals).toHaveLength(1);
  });

  it('overlapping the end of an older interval trims its end', () => {
    const r = insertInterval(base, iv('new', ist('2026-12-14 10:30'), ist('2026-12-14 12:00')));
    expect(r.trims).toEqual([
      expect.objectContaining({
        interval_id: 'old',
        kind: 'trim_end',
        after: [{ start_at: ist('2026-12-14 09:00'), end_at: ist('2026-12-14 10:30') }],
        by_interval_id: 'new',
      }),
    ]);
    expect(findRecordedOverlaps(r.intervals)).toEqual([]);
  });

  it('overlapping the start trims the older start', () => {
    const r = insertInterval(base, iv('new', ist('2026-12-14 08:00'), ist('2026-12-14 09:30')));
    expect(r.trims[0]).toMatchObject({
      kind: 'trim_start',
      after: [{ start_at: ist('2026-12-14 09:30'), end_at: ist('2026-12-14 11:00') }],
    });
  });

  it('inside an older interval splits it with a deterministic new id', () => {
    const r = insertInterval(base, iv('new', ist('2026-12-14 09:30'), ist('2026-12-14 10:00')));
    expect(r.trims[0]).toMatchObject({ kind: 'split', created_ids: ['old.1'] });
    expect(r.intervals.map((i) => [i.id, i.start_at, i.end_at])).toEqual([
      ['old', ist('2026-12-14 09:00'), ist('2026-12-14 09:30')],
      ['new', ist('2026-12-14 09:30'), ist('2026-12-14 10:00')],
      ['old.1', ist('2026-12-14 10:00'), ist('2026-12-14 11:00')],
    ]);
    expect(r.intervals.find((i) => i.id === 'old.1')?.source).toBe('timer');
  });

  it('split uses a caller id factory', () => {
    const r = insertInterval(base, iv('new', ist('2026-12-14 09:30'), ist('2026-12-14 10:00')), {
      makeId: () => 'ULID1',
    });
    expect(r.trims[0]!.created_ids).toEqual(['ULID1']);
  });

  it('fully covering an older interval removes it', () => {
    const r = insertInterval(base, iv('new', ist('2026-12-14 09:00'), ist('2026-12-14 11:00')));
    expect(r.writes[0]).toMatchObject({ op: 'delete', id: 'old' });
    expect(r.trims[0]).toMatchObject({ kind: 'remove', after: [] });
    expect(r.intervals.map((i) => i.id)).toEqual(['new']);
  });

  it('spanning several older intervals trims/removes each', () => {
    const ex = [
      iv('a', ist('2026-12-14 09:00'), ist('2026-12-14 10:00')),
      iv('b', ist('2026-12-14 10:00'), ist('2026-12-14 10:30')),
      iv('c', ist('2026-12-14 10:30'), ist('2026-12-14 12:00'), { source: 'timer' }),
    ];
    const r = insertInterval(ex, iv('n', ist('2026-12-14 09:45'), ist('2026-12-14 11:00')));
    expect(r.trims.map((t) => [t.interval_id, t.kind])).toEqual([
      ['a', 'trim_end'],
      ['b', 'remove'],
      ['c', 'trim_start'],
    ]);
    expect(findRecordedOverlaps(r.intervals)).toEqual([]);
  });

  it('midnight-spanning insert trims both days', () => {
    const ex = [
      iv('late', ist('2026-12-14 22:00'), ist('2026-12-15 00:30')),
      iv('early', ist('2026-12-15 00:30'), ist('2026-12-15 02:00')),
    ];
    const r = insertInterval(ex, iv('n', ist('2026-12-14 23:30'), ist('2026-12-15 01:00')));
    expect(r.trims.map((t) => t.kind)).toEqual(['trim_end', 'trim_start']);
    expect(
      minutesInRange(r.intervals, { start_at: ist('2026-12-14 22:00'), end_at: ist('2026-12-15 02:00') }),
    ).toBe(240);
  });

  it('placeholders are trimmed by recorded time by default, kept with policy keep', () => {
    const ex = [
      iv('u', ist('2026-12-14 09:00'), ist('2026-12-14 12:00'), {
        source: 'unknown',
        project_id: null,
        is_work: false,
      }),
    ];
    const r1 = insertInterval(ex, iv('n', ist('2026-12-14 10:00'), ist('2026-12-14 11:00')));
    expect(r1.trims[0]).toMatchObject({ interval_id: 'u', source: 'unknown', kind: 'split' });
    const r2 = insertInterval(ex, iv('n', ist('2026-12-14 10:00'), ist('2026-12-14 11:00')), {
      placeholderPolicy: 'keep',
    });
    expect(r2.trims).toEqual([]);
    expect(r2.intervals).toHaveLength(2);
  });

  it('unknown only fills gaps and never changes existing rows', () => {
    const ex = [iv('a', ist('2026-12-14 10:00'), ist('2026-12-14 11:00'))];
    const r = insertInterval(
      ex,
      iv('u', ist('2026-12-14 09:00'), ist('2026-12-14 12:00'), { source: 'unknown', project_id: null }),
    );
    expect(r.trims).toEqual([]);
    expect(r.writes.map((w) => w.op)).toEqual(['insert', 'insert']);
    expect(
      r.intervals.filter((i) => i.source === 'unknown').map((i) => [i.id, i.start_at, i.end_at]),
    ).toEqual([
      ['u', ist('2026-12-14 09:00'), ist('2026-12-14 10:00')],
      ['u.1', ist('2026-12-14 11:00'), ist('2026-12-14 12:00')],
    ]);
  });

  it('unknown fully covered by recorded time produces no writes', () => {
    const r = insertInterval(
      base,
      iv('u', ist('2026-12-14 09:30'), ist('2026-12-14 10:00'), { source: 'unknown' }),
    );
    expect(r.writes).toEqual([]);
  });

  it('suggested is an overlay: inserted as-is', () => {
    const r = insertInterval(
      base,
      iv('s', ist('2026-12-14 09:30'), ist('2026-12-14 10:00'), { source: 'suggested' }),
    );
    expect(r.trims).toEqual([]);
    expect(r.intervals).toHaveLength(2);
  });

  it('re-inserting an interval with the same id replaces it without self-trimming', () => {
    const r = insertInterval(
      base,
      iv('old', ist('2026-12-14 09:00'), ist('2026-12-14 10:00'), { source: 'timer' }),
    );
    expect(r.trims).toEqual([]);
    expect(r.intervals).toHaveLength(1);
    expect(r.intervals[0]!.end_at).toBe(ist('2026-12-14 10:00'));
  });

  it('ignores soft-deleted rows', () => {
    const ex = [
      iv('d', ist('2026-12-14 09:00'), ist('2026-12-14 11:00'), { deleted_at: '2026-12-14T00:00:00Z' }),
    ];
    const r = insertInterval(ex, iv('n', ist('2026-12-14 09:30'), ist('2026-12-14 10:00')));
    expect(r.trims).toEqual([]);
  });

  it('rejects empty/negative ranges', () => {
    expect(() => insertInterval([], iv('n', ist('2026-12-14 10:00'), ist('2026-12-14 10:00')))).toThrow(
      RangeError,
    );
  });

  it('normalises non-canonical ISO input', () => {
    const r = insertInterval([], iv('n', '2026-12-14T04:30:00Z', '2026-12-14T05:30:00+00:00'));
    expect(r.intervals[0]!.end_at).toBe('2026-12-14T05:30:00.000Z');
  });
});

describe('other interval helpers', () => {
  it('applyIntervalWrites applies update/delete', () => {
    const a = iv('a', ist('2026-12-14 09:00'), ist('2026-12-14 10:00'));
    const out = applyIntervalWrites([a], [{ op: 'delete', id: 'a', before: a }]);
    expect(out).toEqual([]);
  });
  it('mergeAdjacentIntervals merges same-activity touching rows only', () => {
    const out = mergeAdjacentIntervals([
      iv('b', ist('2026-12-14 10:00'), ist('2026-12-14 11:00')),
      iv('a', ist('2026-12-14 09:00'), ist('2026-12-14 10:00')),
      iv('c', ist('2026-12-14 11:00'), ist('2026-12-14 12:00'), { project_id: 'p_learning' }),
    ]);
    expect(out.map((i) => [i.id, i.end_at])).toEqual([
      ['a', ist('2026-12-14 11:00')],
      ['c', ist('2026-12-14 12:00')],
    ]);
  });
  it('findRecordedOverlaps detects violations and ignores placeholders', () => {
    expect(
      findRecordedOverlaps([
        iv('a', ist('2026-12-14 09:00'), ist('2026-12-14 10:00')),
        iv('b', ist('2026-12-14 09:30'), ist('2026-12-14 10:30'), { source: 'timer' }),
        iv('c', ist('2026-12-14 09:00'), ist('2026-12-14 10:30'), { source: 'suggested' }),
      ]),
    ).toEqual([['a', 'b']]);
  });
  it('sessionToProvisionalInterval subtracts paused time', () => {
    const s = sess('s', ist('2026-12-14 09:00'), null, { paused_ms: 10 * 60_000 });
    const p = sessionToProvisionalInterval(s, ist('2026-12-14 10:00'))!;
    expect(p.end_at).toBe(ist('2026-12-14 09:50'));
    expect(p.source).toBe('timer');
    expect(sessionToProvisionalInterval(s, ist('2026-12-14 09:05'))).toBeNull();
  });
  it('sessionMinutes', () => {
    expect(
      sessionMinutes(sess('s', ist('2026-12-14 09:00'), ist('2026-12-14 10:30'), { paused_ms: 30 * 60_000 })),
    ).toBe(60);
    expect(sessionMinutes(sess('s', ist('2026-12-14 09:00'), null))).toBe(0);
    expect(sessionMinutes(sess('s', ist('2026-12-14 09:00'), null), ist('2026-12-14 09:20'))).toBe(20);
  });
});
