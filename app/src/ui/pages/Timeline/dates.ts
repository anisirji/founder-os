import { addDays, format, startOfMonth, startOfWeek } from 'date-fns';
import type { TimelineView } from '../../types';

const parseDay = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, day ?? 1);
};
const toDay = (d: Date) => format(d, 'yyyy-MM-dd');

/** Today's local date in an IANA zone. */
export function todayIn(tz: string | undefined, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    return toDay(now);
  }
}

/** First local date and number of days the view needs (week starts Monday; month = 6-week grid). */
export function rangeFor(view: TimelineView, date: string): { start: string; days: number } {
  const d = parseDay(date);
  if (view === 'day') return { start: date, days: 1 };
  if (view === 'week') return { start: toDay(startOfWeek(d, { weekStartsOn: 1 })), days: 7 };
  return { start: toDay(startOfWeek(startOfMonth(d), { weekStartsOn: 1 })), days: 42 };
}

export const shiftDay = (date: string, n: number) => toDay(addDays(parseDay(date), n));

/** "HH:mm" of an instant in a zone. */
export function hhmm(iso: string, tz?: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));
}

export function dayLabel(iso: string, tz?: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(iso));
}

export const minutes = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 60000);
