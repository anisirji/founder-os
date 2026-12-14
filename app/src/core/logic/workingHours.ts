/**
 * Working hours (DECISIONS #9) and check-in due slots (SPEC §5.2).
 *
 * Working hours are wall-clock windows per weekday in an IANA timezone. A window is
 * half-open [start, end). "24:00" is allowed as an end. Overnight windows (end <= start) are
 * not supported and are treated as no window for that day.
 *
 * Check-in slots: local wall-clock times that are a multiple of `cadenceMinutes` after local
 * midnight (60 → on the hour), restricted to (window start, window end]. The slot AT the
 * window start is excluded (nothing to ask about yet); the slot AT the window end is included
 * (it covers the last hour). Wall times that do not exist because of DST are skipped.
 */
import type { CheckinSettings, DayHours, IsoUtc, LocalDate, Range, Weekday, WorkingHours } from './types';
import { addLocalDays, localDateOf, parseWallTime, toMs, weekdayOfLocalDate, zonedToUtc } from './time';

export const DEFAULT_WORKING_HOURS: WorkingHours = {
  timezone: 'Asia/Kolkata',
  days: {
    0: null,
    1: { start: '09:00', end: '19:00' },
    2: { start: '09:00', end: '19:00' },
    3: { start: '09:00', end: '19:00' },
    4: { start: '09:00', end: '19:00' },
    5: { start: '09:00', end: '19:00' },
    6: { start: '09:00', end: '19:00' },
  },
};

export const DEFAULT_CHECKIN_SETTINGS: CheckinSettings = {
  workingHours: DEFAULT_WORKING_HOURS,
  cadenceMinutes: 60,
};

/** Safety cap on day iteration so a bad input can never loop forever. */
const MAX_DAYS = 400;

function dayHours(wh: WorkingHours, date: LocalDate): { start: number; end: number } | null {
  const h: DayHours | null | undefined = wh.days[weekdayOfLocalDate(date) as Weekday];
  if (!h) return null;
  const start = parseWallTime(h.start);
  const end = parseWallTime(h.end);
  if (end <= start) return null;
  return { start, end };
}

/** The working window of a local date as a UTC range, or null when it is a day off. */
export function workingWindowForDate(date: LocalDate, wh: WorkingHours): Range | null {
  const h = dayHours(wh, date);
  if (!h) return null;
  const start = zonedToUtc(date, h.start, wh.timezone, true)!;
  const end = zonedToUtc(date, h.end, wh.timezone, true)!;
  if (toMs(end) <= toMs(start)) return null;
  return { start_at: start, end_at: end };
}

/** Working windows (UTC ranges) overlapping [from, to), clipped to it, in order. */
export function workingWindowsBetween(from: IsoUtc, to: IsoUtc, wh: WorkingHours): Range[] {
  const fromMs = toMs(from);
  const toMsV = toMs(to);
  if (toMsV <= fromMs) return [];
  if (toMsV - fromMs > MAX_DAYS * 86_400_000) throw new RangeError('Range too large (max 400 days)');
  const out: Range[] = [];
  let date = addLocalDays(localDateOf(from, wh.timezone), -1);
  const last = addLocalDays(localDateOf(to, wh.timezone), 1);
  for (; date <= last; date = addLocalDays(date, 1)) {
    const w = workingWindowForDate(date, wh);
    if (!w) continue;
    const s = Math.max(fromMs, toMs(w.start_at));
    const e = Math.min(toMsV, toMs(w.end_at));
    if (e > s) out.push({ start_at: new Date(s).toISOString(), end_at: new Date(e).toISOString() });
  }
  return out;
}

/** Is `now` inside the working window of its local day? (half-open [start, end)) */
export function isWithinWorkingHours(now: IsoUtc, wh: WorkingHours): boolean {
  const n = toMs(now);
  // Check the local date and the day before (a window ending at 24:00 belongs to "yesterday"
  // only at exactly midnight, which is excluded by half-open semantics, but be safe).
  const date = localDateOf(now, wh.timezone);
  for (const d of [date, addLocalDays(date, -1)]) {
    const w = workingWindowForDate(d, wh);
    if (w && n >= toMs(w.start_at) && n < toMs(w.end_at)) return true;
  }
  return false;
}

/** The working window containing `now` (half-open), or null. */
export function currentWorkingWindow(now: IsoUtc, wh: WorkingHours): Range | null {
  const n = toMs(now);
  const date = localDateOf(now, wh.timezone);
  for (const d of [date, addLocalDays(date, -1)]) {
    const w = workingWindowForDate(d, wh);
    if (w && n >= toMs(w.start_at) && n < toMs(w.end_at)) return w;
  }
  return null;
}

export interface DueSlot {
  due_at: IsoUtc;
  /** The working window this slot belongs to. */
  window: Range;
}

function slotsForDate(date: LocalDate, settings: CheckinSettings): DueSlot[] {
  const { workingHours: wh, cadenceMinutes } = settings;
  if (!(cadenceMinutes > 0) || !Number.isFinite(cadenceMinutes)) {
    throw new RangeError('cadenceMinutes must be a positive number');
  }
  const h = dayHours(wh, date);
  const window = workingWindowForDate(date, wh);
  if (!h || !window) return [];
  const out: DueSlot[] = [];
  const first = Math.floor(h.start / cadenceMinutes) * cadenceMinutes + cadenceMinutes;
  for (let m = first; m <= h.end; m += cadenceMinutes) {
    if (m <= h.start) continue;
    const iso = zonedToUtc(date, m, wh.timezone, false);
    if (!iso) continue; // wall time skipped by DST
    if (out.some((s) => s.due_at === iso)) continue;
    out.push({ due_at: iso, window });
  }
  return out;
}

/**
 * All check-in due slots in (from, to] in chronological order.
 * Throws RangeError if the span is more than 400 days.
 */
export function dueSlotsBetween(from: IsoUtc, to: IsoUtc, settings: CheckinSettings): DueSlot[] {
  const fromMs = toMs(from);
  const toMsV = toMs(to);
  if (toMsV <= fromMs) return [];
  if (toMsV - fromMs > MAX_DAYS * 86_400_000) throw new RangeError('Range too large (max 400 days)');
  const tz = settings.workingHours.timezone;
  const out: DueSlot[] = [];
  let date = addLocalDays(localDateOf(from, tz), -1);
  const last = addLocalDays(localDateOf(to, tz), 1);
  for (; date <= last; date = addLocalDays(date, 1)) {
    for (const slot of slotsForDate(date, settings)) {
      const t = toMs(slot.due_at);
      if (t > fromMs && t <= toMsV) out.push(slot);
    }
  }
  return out.sort((a, b) => toMs(a.due_at) - toMs(b.due_at));
}

/** The next due slot strictly after `now` (searches up to 400 days ahead), or null. */
export function nextCheckinDue(now: IsoUtc, settings: CheckinSettings): DueSlot | null {
  const tz = settings.workingHours.timezone;
  const n = toMs(now);
  let date = addLocalDays(localDateOf(now, tz), -1);
  for (let i = 0; i < MAX_DAYS; i++, date = addLocalDays(date, 1)) {
    const hit = slotsForDate(date, settings).find((s) => toMs(s.due_at) > n);
    if (hit) return hit;
  }
  return null;
}

/** The latest due slot at or before `now` (searches up to 400 days back), or null. */
export function latestDueSlotAtOrBefore(now: IsoUtc, settings: CheckinSettings): DueSlot | null {
  const tz = settings.workingHours.timezone;
  const n = toMs(now);
  let date = addLocalDays(localDateOf(now, tz), 1);
  for (let i = 0; i < MAX_DAYS; i++, date = addLocalDays(date, -1)) {
    const slots = slotsForDate(date, settings).filter((s) => toMs(s.due_at) <= n);
    const hit = slots[slots.length - 1];
    if (hit) return hit;
  }
  return null;
}
