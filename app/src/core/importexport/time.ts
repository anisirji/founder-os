/**
 * Timezone helpers with no dependencies beyond Intl.
 *
 * `.anios.json` files may contain wall-clock times without an offset ("2026-12-15T14:00"). Those are
 * read in the file's IANA `timezone` and converted to canonical UTC ISO ("2026-12-15T08:30:00.000Z").
 * Times that carry "Z" or "+05:30" are used as-is.
 *
 * DST rules: a wall time inside a spring-forward gap moves forward by the gap length (02:30 → 03:30);
 * an ambiguous wall time in a fall-back overlap resolves to the earlier instant.
 */

/** Date-time with optional seconds/millis and optional offset. A space is accepted instead of "T". */
export const DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:?\d{2})?$/;
export const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatterCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatterCache.set(timeZone, f);
  }
  return f;
}

/** True when `tz` is an IANA zone (or "UTC") the runtime knows. */
export function isValidTimeZone(tz: string): boolean {
  if (!tz || typeof tz !== 'string') return false;
  try {
    formatter(tz);
    return true;
  } catch {
    return false;
  }
}

/** Wall-clock parts of an instant in a zone. */
export function wallParts(utcMs: number, timeZone: string) {
  const parts = formatter(timeZone).formatToParts(new Date(utcMs));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}

/** Offset (local − UTC) in ms of `timeZone` at instant `utcMs`. */
export function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const p = wallParts(utcMs, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const truncated = Math.floor(utcMs / 1000) * 1000;
  return asUtc - truncated;
}

/** Convert a wall-clock time in `timeZone` to epoch ms (see DST rules above). */
export function wallTimeToUtcMs(
  w: { year: number; month: number; day: number; hour: number; minute: number; second?: number; ms?: number },
  timeZone: string,
): number {
  const wallAsUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second ?? 0, w.ms ?? 0);
  const DAY = 86_400_000;
  const before = zoneOffsetMs(wallAsUtc - DAY, timeZone);
  const after = zoneOffsetMs(wallAsUtc + DAY, timeZone);
  const candidates = [wallAsUtc - before, wallAsUtc - after].filter(
    (c) => zoneOffsetMs(c, timeZone) === wallAsUtc - c,
  );
  if (candidates.length > 0) return Math.min(...candidates);
  // In a gap: shift forward using the pre-transition offset.
  return wallAsUtc - before;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Structural validity of a YYYY-MM-DD date (real calendar day). */
export function isValidDateString(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  return mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo);
}

/** Structural validity of a date-time string accepted by DATETIME_RE. */
export function isValidDateTimeString(s: string): boolean {
  const m = DATETIME_RE.exec(s);
  if (!m) return false;
  const [, y, mo, d, h, mi, sec, , off] = m;
  if (!isValidDateString(`${y}-${mo}-${d}`)) return false;
  if (Number(h) > 23 || Number(mi) > 59 || (sec !== undefined && Number(sec) > 59)) return false;
  if (off && off !== 'Z') {
    const digits = off.replace(':', '');
    const oh = Number(digits.slice(1, 3));
    const om = Number(digits.slice(3, 5));
    if (oh > 14 || om > 59) return false;
  }
  return true;
}

/** True when the string carries an explicit offset ("Z" or "+05:30"). */
export function hasOffset(s: string): boolean {
  const m = DATETIME_RE.exec(s);
  return Boolean(m && m[8]);
}

/**
 * Convert an accepted date-time string to canonical UTC ISO. Strings without an offset are read in
 * `timeZone`. Throws RangeError on an invalid string or zone.
 */
export function toUtcIso(s: string, timeZone: string): string {
  const m = DATETIME_RE.exec(s);
  if (!m || !isValidDateTimeString(s)) throw new RangeError(`Invalid date-time: ${s}`);
  const [, y, mo, d, h, mi, sec, frac, off] = m;
  const ms = frac ? Number(frac.padEnd(3, '0')) : 0;
  const parts = {
    year: Number(y),
    month: Number(mo),
    day: Number(d),
    hour: Number(h),
    minute: Number(mi),
    second: sec ? Number(sec) : 0,
    ms,
  };
  if (off) {
    let offsetMin = 0;
    if (off !== 'Z') {
      const digits = off.replace(':', '');
      const sign = digits[0] === '-' ? -1 : 1;
      offsetMin = sign * (Number(digits.slice(1, 3)) * 60 + Number(digits.slice(3, 5)));
    }
    const wallAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
      ms,
    );
    return new Date(wallAsUtc - offsetMin * 60_000).toISOString();
  }
  if (!isValidTimeZone(timeZone)) throw new RangeError(`Invalid timezone: ${timeZone}`);
  return new Date(wallTimeToUtcMs(parts, timeZone)).toISOString();
}

/** End of a local calendar day (23:59:00) in `timeZone`, as UTC ISO. Used for date-only due dates. */
export function endOfLocalDayUtcIso(date: string, timeZone: string): string {
  if (!isValidDateString(date)) throw new RangeError(`Invalid date: ${date}`);
  return toUtcIso(`${date}T23:59:00`, timeZone);
}

/** Local calendar date (YYYY-MM-DD) of an instant in `timeZone`. */
export function localDateOf(instant: Date | string | number, timeZone: string): string {
  const ms =
    instant instanceof Date ? instant.getTime() : typeof instant === 'number' ? instant : Date.parse(instant);
  const p = wallParts(ms, timeZone);
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}
