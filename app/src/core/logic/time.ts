/**
 * Small, pure time helpers shared by every module.
 * All instants are UTC ISO strings; wall-clock maths happens in an explicit IANA timezone.
 */
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import type { IsoUtc, LocalDate, Range, TimeZone, WallTime, Weekday } from './types';

export const MINUTE_MS = 60_000;
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

/** Parse an ISO timestamp to epoch ms. Throws RangeError on an invalid string. */
export function toMs(iso: IsoUtc): number {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) throw new RangeError(`Invalid ISO timestamp: ${iso}`);
  return ms;
}

/** Epoch ms → canonical UTC ISO ("2026-12-14T09:00:00.000Z"). */
export function toIso(ms: number): IsoUtc {
  return new Date(ms).toISOString();
}

/** Normalise any parseable ISO string to canonical UTC form. */
export function normalizeIso(iso: IsoUtc): IsoUtc {
  return toIso(toMs(iso));
}

export function minutesBetween(startIso: IsoUtc, endIso: IsoUtc): number {
  return (toMs(endIso) - toMs(startIso)) / MINUTE_MS;
}

export function rangeMinutes(r: Range): number {
  return Math.max(0, minutesBetween(r.start_at, r.end_at));
}

/** Overlap in ms of two half-open ms ranges (0 when disjoint or touching). */
export function overlapMs(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

export function rangesOverlap(a: Range, b: Range): boolean {
  return overlapMs(toMs(a.start_at), toMs(a.end_at), toMs(b.start_at), toMs(b.end_at)) > 0;
}

/** Local calendar date of an instant in a timezone. */
export function localDateOf(iso: IsoUtc, tz: TimeZone): LocalDate {
  return formatInTimeZone(new Date(toMs(iso)), tz, 'yyyy-MM-dd');
}

/** Local wall time "HH:mm" of an instant in a timezone. */
export function localTimeOf(iso: IsoUtc, tz: TimeZone): WallTime {
  return formatInTimeZone(new Date(toMs(iso)), tz, 'HH:mm');
}

/** Minutes since local midnight (wall clock) of an instant. */
export function localMinutesOfDay(iso: IsoUtc, tz: TimeZone): number {
  const [h, m] = localTimeOf(iso, tz).split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** Weekday (0 = Sunday) of a local date string. Timezone-free. */
export function weekdayOfLocalDate(date: LocalDate): Weekday {
  const [y, mo, d] = parseLocalDate(date);
  return new Date(Date.UTC(y, mo - 1, d)).getUTCDay() as Weekday;
}

export function parseLocalDate(date: LocalDate): [number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new RangeError(`Invalid local date: ${date}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** Add whole calendar days to a local date string. Timezone-free (no DST effects). */
export function addLocalDays(date: LocalDate, days: number): LocalDate {
  const [y, mo, d] = parseLocalDate(date);
  return new Date(Date.UTC(y, mo - 1, d + days)).toISOString().slice(0, 10);
}

/** Parse "HH:mm" to minutes since midnight. "24:00" → 1440. */
export function parseWallTime(t: WallTime): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (!m) throw new RangeError(`Invalid wall time: ${t}`);
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59 || (h === 24 && min !== 0)) throw new RangeError(`Invalid wall time: ${t}`);
  return h * 60 + min;
}

export function formatWallTime(minutes: number): WallTime {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Convert a local wall-clock time on a local date to a UTC instant.
 * `minutesOfDay` may be 1440 (= next day's midnight).
 * Returns null when that wall time does not exist (DST spring-forward gap) unless `lenient`.
 */
export function zonedToUtc(
  date: LocalDate,
  minutesOfDay: number,
  tz: TimeZone,
  lenient = false,
): IsoUtc | null {
  let d = date;
  let mins = minutesOfDay;
  while (mins >= 1440) {
    d = addLocalDays(d, 1);
    mins -= 1440;
  }
  const wall = `${d} ${formatWallTime(mins)}:00`;
  const utc = fromZonedTime(wall, tz);
  const iso = utc.toISOString();
  if (!lenient) {
    const back = formatInTimeZone(utc, tz, 'yyyy-MM-dd HH:mm:ss');
    if (back !== wall) return null;
  }
  return iso;
}

/** UTC instant of local midnight starting `date` (lenient: midnight gaps resolve forward). */
export function startOfLocalDay(date: LocalDate, tz: TimeZone): IsoUtc {
  return zonedToUtc(date, 0, tz, true) as IsoUtc;
}

/** The local day [00:00, next 00:00) as a UTC range. Handles 23h/25h DST days. */
export function localDayRange(date: LocalDate, tz: TimeZone): Range {
  return { start_at: startOfLocalDay(date, tz), end_at: startOfLocalDay(addLocalDays(date, 1), tz) };
}

/**
 * The local week containing `iso` as a UTC range. `weekStartsOn` 1 = Monday (default).
 */
export function localWeekRange(iso: IsoUtc, tz: TimeZone, weekStartsOn: Weekday = 1): Range {
  const date = localDateOf(iso, tz);
  const wd = weekdayOfLocalDate(date);
  const back = (wd - weekStartsOn + 7) % 7;
  const start = addLocalDays(date, -back);
  return { start_at: startOfLocalDay(start, tz), end_at: startOfLocalDay(addLocalDays(start, 7), tz) };
}

export function isActive<T extends { deleted_at?: IsoUtc | null }>(row: T): boolean {
  return row.deleted_at == null;
}
