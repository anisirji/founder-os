import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CHECKIN_SETTINGS,
  DEFAULT_WORKING_HOURS,
  currentWorkingWindow,
  dueSlotsBetween,
  isWithinWorkingHours,
  latestDueSlotAtOrBefore,
  nextCheckinDue,
  workingWindowForDate,
  workingWindowsBetween,
} from '@core/logic/workingHours';
import type { CheckinSettings, WorkingHours } from '@core/logic/types';
import { LON, ist, lon } from './helpers';

const LONDON: WorkingHours = { ...DEFAULT_WORKING_HOURS, timezone: LON };
const lonSettings: CheckinSettings = { workingHours: LONDON, cadenceMinutes: 60 };

describe('isWithinWorkingHours (Kolkata, default Mon–Sat 09–19)', () => {
  it('inside / boundaries are half-open', () => {
    expect(isWithinWorkingHours(ist('2026-12-14 09:00'), DEFAULT_WORKING_HOURS)).toBe(true);
    expect(isWithinWorkingHours(ist('2026-12-14 18:59'), DEFAULT_WORKING_HOURS)).toBe(true);
    expect(isWithinWorkingHours(ist('2026-12-14 19:00'), DEFAULT_WORKING_HOURS)).toBe(false);
    expect(isWithinWorkingHours(ist('2026-12-14 08:59'), DEFAULT_WORKING_HOURS)).toBe(false);
  });
  it('Sunday is off', () => {
    expect(isWithinWorkingHours(ist('2026-12-20 12:00'), DEFAULT_WORKING_HOURS)).toBe(false);
  });
  it('uses the local weekday, not the UTC one', () => {
    // Monday 00:30 IST is still Sunday in UTC.
    const wh: WorkingHours = { timezone: 'Asia/Kolkata', days: { 1: { start: '00:00', end: '02:00' } } };
    expect(isWithinWorkingHours(ist('2026-12-14 00:30'), wh)).toBe(true);
  });
  it('per-day configuration and 24:00 end', () => {
    const wh: WorkingHours = { timezone: 'Asia/Kolkata', days: { 2: { start: '13:00', end: '24:00' } } };
    expect(isWithinWorkingHours(ist('2026-12-15 23:59'), wh)).toBe(true);
    expect(isWithinWorkingHours(ist('2026-12-16 00:00'), wh)).toBe(false);
    expect(isWithinWorkingHours(ist('2026-12-14 14:00'), wh)).toBe(false);
  });
  it('overnight windows are rejected (treated as no window)', () => {
    const wh: WorkingHours = { timezone: 'Asia/Kolkata', days: { 1: { start: '22:00', end: '02:00' } } };
    expect(workingWindowForDate('2026-12-14', wh)).toBeNull();
  });
  it('London: in BST and GMT the wall clock is what counts', () => {
    expect(isWithinWorkingHours(lon('2026-07-06 09:00'), LONDON)).toBe(true);
    expect(isWithinWorkingHours('2026-07-06T08:30:00.000Z', LONDON)).toBe(true); // 09:30 BST
    expect(isWithinWorkingHours('2026-12-14T08:30:00.000Z', LONDON)).toBe(false); // 08:30 GMT
  });
  it('currentWorkingWindow', () => {
    expect(currentWorkingWindow(ist('2026-12-14 12:00'), DEFAULT_WORKING_HOURS)).toEqual({
      start_at: ist('2026-12-14 09:00'),
      end_at: ist('2026-12-14 19:00'),
    });
    expect(currentWorkingWindow(ist('2026-12-14 20:00'), DEFAULT_WORKING_HOURS)).toBeNull();
  });
  it('workingWindowsBetween clips and skips Sunday', () => {
    const w = workingWindowsBetween(ist('2026-12-19 18:00'), ist('2026-12-21 10:00'), DEFAULT_WORKING_HOURS);
    expect(w).toEqual([
      { start_at: ist('2026-12-19 18:00'), end_at: ist('2026-12-19 19:00') },
      { start_at: ist('2026-12-21 09:00'), end_at: ist('2026-12-21 10:00') },
    ]);
    expect(
      workingWindowsBetween(ist('2026-12-21 10:00'), ist('2026-12-21 10:00'), DEFAULT_WORKING_HOURS),
    ).toEqual([]);
  });
});

describe('check-in slots', () => {
  it('hourly slots on a working day are 10:00 … 19:00 (not 09:00)', () => {
    const slots = dueSlotsBetween(ist('2026-12-14 00:00'), ist('2026-12-15 00:00'), DEFAULT_CHECKIN_SETTINGS);
    expect(slots.map((s) => s.due_at)).toEqual(
      [10, 11, 12, 13, 14, 15, 16, 17, 18, 19].map((h) => ist(`2026-12-14 ${String(h).padStart(2, '0')}:00`)),
    );
  });
  it('(from, to] semantics', () => {
    const slots = dueSlotsBetween(ist('2026-12-14 10:00'), ist('2026-12-14 12:00'), DEFAULT_CHECKIN_SETTINGS);
    expect(slots.map((s) => s.due_at)).toEqual([ist('2026-12-14 11:00'), ist('2026-12-14 12:00')]);
  });
  it('non-hour start: first slot is the next aligned time', () => {
    const s: CheckinSettings = {
      cadenceMinutes: 60,
      workingHours: { timezone: 'Asia/Kolkata', days: { 1: { start: '09:30', end: '12:00' } } },
    };
    expect(dueSlotsBetween(ist('2026-12-14 00:00'), ist('2026-12-15 00:00'), s).map((x) => x.due_at)).toEqual(
      [ist('2026-12-14 10:00'), ist('2026-12-14 11:00'), ist('2026-12-14 12:00')],
    );
  });
  it('30-minute cadence', () => {
    const s: CheckinSettings = { ...DEFAULT_CHECKIN_SETTINGS, cadenceMinutes: 30 };
    expect(dueSlotsBetween(ist('2026-12-14 09:00'), ist('2026-12-14 10:30'), s).map((x) => x.due_at)).toEqual(
      [ist('2026-12-14 09:30'), ist('2026-12-14 10:00'), ist('2026-12-14 10:30')],
    );
  });
  it('rejects bad cadence', () => {
    expect(() =>
      dueSlotsBetween(ist('2026-12-14 09:00'), ist('2026-12-14 10:30'), {
        ...DEFAULT_CHECKIN_SETTINGS,
        cadenceMinutes: 0,
      }),
    ).toThrow();
  });
  it('nextCheckinDue: within day, after end of day, over Sunday', () => {
    expect(nextCheckinDue(ist('2026-12-14 10:00'), DEFAULT_CHECKIN_SETTINGS)!.due_at).toBe(
      ist('2026-12-14 11:00'),
    );
    expect(nextCheckinDue(ist('2026-12-14 10:01'), DEFAULT_CHECKIN_SETTINGS)!.due_at).toBe(
      ist('2026-12-14 11:00'),
    );
    expect(nextCheckinDue(ist('2026-12-14 19:00'), DEFAULT_CHECKIN_SETTINGS)!.due_at).toBe(
      ist('2026-12-15 10:00'),
    );
    expect(nextCheckinDue(ist('2026-12-19 19:30'), DEFAULT_CHECKIN_SETTINGS)!.due_at).toBe(
      ist('2026-12-21 10:00'),
    );
  });
  it('nextCheckinDue returns null when no working days are configured', () => {
    expect(
      nextCheckinDue(ist('2026-12-14 10:00'), {
        cadenceMinutes: 60,
        workingHours: { timezone: 'Asia/Kolkata', days: {} },
      }),
    ).toBeNull();
  });
  it('latestDueSlotAtOrBefore', () => {
    expect(latestDueSlotAtOrBefore(ist('2026-12-14 11:00'), DEFAULT_CHECKIN_SETTINGS)!.due_at).toBe(
      ist('2026-12-14 11:00'),
    );
    expect(latestDueSlotAtOrBefore(ist('2026-12-14 11:59'), DEFAULT_CHECKIN_SETTINGS)!.due_at).toBe(
      ist('2026-12-14 11:00'),
    );
    expect(latestDueSlotAtOrBefore(ist('2026-12-14 09:30'), DEFAULT_CHECKIN_SETTINGS)!.due_at).toBe(
      ist('2026-12-12 19:00'),
    );
  });
  it('London DST: slots stay on the local hour on both sides of the change', () => {
    const spring = dueSlotsBetween(lon('2026-03-28 00:00'), lon('2026-03-31 00:00'), lonSettings).map(
      (s) => s.due_at,
    );
    expect(spring).toContain(lon('2026-03-28 10:00')); // GMT: 10:00Z
    expect(spring).toContain(lon('2026-03-30 10:00')); // BST: 09:00Z
    expect(lon('2026-03-30 10:00')).toBe('2026-03-30T09:00:00.000Z');
    // Sunday 29th is not a working day
    expect(spring.filter((s) => s.startsWith('2026-03-29'))).toEqual([]);
  });
  it('London: a cadence crossing the skipped 01:00–02:00 hour skips the missing wall time', () => {
    const s: CheckinSettings = {
      cadenceMinutes: 30,
      workingHours: { timezone: LON, days: { 0: { start: '00:00', end: '03:00' } } },
    };
    const slots = dueSlotsBetween(lon('2026-03-29 00:00'), lon('2026-03-29 04:00'), s).map((x) => x.due_at);
    // 00:30, (01:00 and 01:30 do not exist), 02:00, 02:30, 03:00
    expect(slots).toEqual([
      '2026-03-29T00:30:00.000Z',
      '2026-03-29T01:00:00.000Z',
      '2026-03-29T01:30:00.000Z',
      '2026-03-29T02:00:00.000Z',
    ]);
  });
  it('London autumn: repeated wall hour yields unique slots', () => {
    const s: CheckinSettings = {
      cadenceMinutes: 60,
      workingHours: { timezone: LON, days: { 0: { start: '00:00', end: '04:00' } } },
    };
    const slots = dueSlotsBetween(lon('2026-10-25 00:00'), lon('2026-10-25 05:00'), s).map((x) => x.due_at);
    expect(new Set(slots).size).toBe(slots.length);
    expect(slots).toHaveLength(4); // 01:00, 02:00, 03:00, 04:00 local
  });
});
