import { describe, expect, it } from 'vitest';
import {
  addLocalDays,
  localDateOf,
  localDayRange,
  localWeekRange,
  minutesBetween,
  parseWallTime,
  toMs,
  weekdayOfLocalDate,
  zonedToUtc,
} from '@core/logic/time';
import { IST, LON } from './helpers';

describe('time helpers', () => {
  it('toMs rejects garbage', () => {
    expect(() => toMs('nope')).toThrow(RangeError);
  });
  it('local date across midnight in Kolkata', () => {
    expect(localDateOf('2026-12-14T18:29:00.000Z', IST)).toBe('2026-12-14');
    expect(localDateOf('2026-12-14T18:30:00.000Z', IST)).toBe('2026-12-15');
  });
  it('addLocalDays crosses months and years', () => {
    expect(addLocalDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addLocalDays('2024-03-01', -1)).toBe('2024-02-29');
  });
  it('weekday of local date', () => {
    expect(weekdayOfLocalDate('2026-12-14')).toBe(1); // Monday
    expect(weekdayOfLocalDate('2026-12-20')).toBe(0);
  });
  it('London DST days are 23h and 25h long', () => {
    const spring = localDayRange('2026-03-29', LON);
    const autumn = localDayRange('2026-10-25', LON);
    expect(minutesBetween(spring.start_at, spring.end_at)).toBe(23 * 60);
    expect(minutesBetween(autumn.start_at, autumn.end_at)).toBe(25 * 60);
  });
  it('zonedToUtc returns null for a skipped wall time unless lenient', () => {
    expect(zonedToUtc('2026-03-29', 90, LON)).toBeNull();
    expect(zonedToUtc('2026-03-29', 90, LON, true)).not.toBeNull();
    expect(zonedToUtc('2026-12-14', 540, IST)).toBe('2026-12-14T03:30:00.000Z');
    expect(zonedToUtc('2026-12-14', 1440, IST)).toBe('2026-12-14T18:30:00.000Z');
  });
  it('week range is Monday-based local week', () => {
    const w = localWeekRange('2026-12-16T06:00:00.000Z', IST);
    expect(w.start_at).toBe('2026-12-13T18:30:00.000Z');
    expect(w.end_at).toBe('2026-12-20T18:30:00.000Z');
  });
  it('parseWallTime validates', () => {
    expect(parseWallTime('24:00')).toBe(1440);
    expect(() => parseWallTime('24:30')).toThrow();
    expect(() => parseWallTime('9am')).toThrow();
  });
});
