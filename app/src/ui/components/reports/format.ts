import type { LocalDate, Ratio } from './types';

/** 190 → "3h 10m", 45 → "45m", 120 → "2h", 0 → "0m". */
export function fmtMinutes(min: number): string {
  const m = Math.max(0, Math.round(min));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r}m`;
  return r === 0 ? `${h}h` : `${h}h ${r}m`;
}

/** Axis ticks: minutes shown as whole/half hours. */
export function fmtHoursTick(min: number): string {
  const h = min / 60;
  return `${Number.isInteger(h) ? h : h.toFixed(1)}h`;
}

/** 0.834 → "83%", null → "—". */
export function fmtPct(r: Ratio | undefined): string {
  if (r === null || r === undefined || Number.isNaN(r)) return '—';
  return `${Math.round(r * 100)}%`;
}

function parseLocalDate(d: LocalDate): Date {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, day ?? 1, 12));
}

/** "2026-12-14" → "Mon". */
export function fmtWeekday(d: LocalDate): string {
  return parseLocalDate(d).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
}

/** "2026-12-14" → "14 Dec". */
export function fmtDayMonth(d: LocalDate): string {
  return parseLocalDate(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

/** "2026-12-14" → "Mon 14 Dec". */
export function fmtDayLong(d: LocalDate): string {
  return `${fmtWeekday(d)} ${fmtDayMonth(d)}`;
}

/** Week label: "7–13 Dec" given its first day. */
export function fmtWeekRange(start: LocalDate, days = 7): string {
  const s = parseLocalDate(start);
  const e = new Date(s.getTime() + (days - 1) * 86_400_000);
  const sameMonth = s.getUTCMonth() === e.getUTCMonth();
  const sDay = s.getUTCDate();
  const eStr = e.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  if (sameMonth) return `${sDay}–${eStr}`;
  const sStr = s.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return `${sStr} – ${eStr}`;
}

/** ISO instant → "09:30" in the given IANA zone (defaults to the runtime zone). */
export function fmtClock(iso: string, timeZone?: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone,
  });
}

export function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}
