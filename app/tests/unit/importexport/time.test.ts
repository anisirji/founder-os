import { describe, expect, it } from 'vitest';
import { endOfLocalDayUtcIso, isValidTimeZone, localDateOf, toUtcIso } from '@core/importexport';

describe('toUtcIso', () => {
  it('reads times without offset in the file timezone', () => {
    expect(toUtcIso('2026-12-15T14:00', 'Asia/Kolkata')).toBe('2026-12-15T08:30:00.000Z');
    expect(toUtcIso('2026-12-15T14:00:30', 'Asia/Kolkata')).toBe('2026-12-15T08:30:30.000Z');
    expect(toUtcIso('2026-12-15 00:15', 'Asia/Kolkata')).toBe('2026-12-14T18:45:00.000Z');
    expect(toUtcIso('2026-07-01T09:00', 'America/New_York')).toBe('2026-07-01T13:00:00.000Z');
    expect(toUtcIso('2026-12-01T09:00', 'America/New_York')).toBe('2026-12-01T14:00:00.000Z');
  });

  it('keeps explicit offsets', () => {
    expect(toUtcIso('2026-12-15T14:00Z', 'Asia/Kolkata')).toBe('2026-12-15T14:00:00.000Z');
    expect(toUtcIso('2026-12-15T14:00:00+05:30', 'America/New_York')).toBe('2026-12-15T08:30:00.000Z');
    expect(toUtcIso('2026-12-15T14:00:00.5-0100', 'UTC')).toBe('2026-12-15T15:00:00.500Z');
  });

  it('handles DST gaps (forward) and overlaps (earlier instant)', () => {
    // 2026-03-08 02:30 does not exist in New York → 03:30 EDT
    expect(toUtcIso('2026-03-08T02:30', 'America/New_York')).toBe('2026-03-08T07:30:00.000Z');
    // 2026-11-01 01:30 happens twice → first (EDT)
    expect(toUtcIso('2026-11-01T01:30', 'America/New_York')).toBe('2026-11-01T05:30:00.000Z');
  });

  it('rejects invalid input', () => {
    expect(() => toUtcIso('2026-02-30T10:00', 'UTC')).toThrow();
    expect(() => toUtcIso('2026-12-15T25:00', 'UTC')).toThrow();
    expect(() => toUtcIso('2026-12-15T10:00', 'Mars/Base')).toThrow();
  });

  it('date helpers', () => {
    expect(endOfLocalDayUtcIso('2026-12-16', 'Asia/Kolkata')).toBe('2026-12-16T18:29:00.000Z');
    expect(localDateOf('2026-12-14T19:00:00Z', 'Asia/Kolkata')).toBe('2026-12-15');
    expect(isValidTimeZone('Asia/Kolkata')).toBe(true);
    expect(isValidTimeZone('Nowhere/City')).toBe(false);
  });
});
