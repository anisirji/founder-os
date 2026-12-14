import { usePreference } from '../../hooks/preferences';

const SYSTEM_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The `work.timezone` preference (falls back to the system zone while loading). */
export function useTimezone(): string {
  return usePreference('work.timezone') || SYSTEM_TZ;
}

const isDateOnly = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

/** "14 Dec" for a local date (YYYY-MM-DD) or a UTC instant shown in `tz`. */
export function dateLabel(value: string | null | undefined, tz: string): string {
  if (!value) return '';
  if (isDateOnly(value))
    return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
      new Date(`${value}T00:00:00Z`),
    );
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: tz }).format(
    new Date(value),
  );
}

/** "Thu 17 Dec, 10:00" for an instant in `tz`. */
export function dateTimeLabel(value: string | null | undefined, tz: string): string {
  if (!value) return '';
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: tz,
  }).format(new Date(value));
}

/** UTC instant → the local date in `tz` as YYYY-MM-DD (for <input type="date">). */
export function localDateInput(value: string | null | undefined, tz: string): string {
  if (!value) return '';
  if (isDateOnly(value)) return value;
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: tz,
  }).format(new Date(value));
}

/** Today's local date in `tz` (YYYY-MM-DD). */
export const todayLocal = (tz: string) => localDateInput(new Date().toISOString(), tz);

/** Local weekday in `tz` (0 = Sunday … 6 = Saturday). */
export function localWeekday(tz: string, at = new Date()): number {
  const name = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: tz }).format(at);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(name);
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** "interview" → "Interview" (tracker stages / lead statuses) */
export const stageLabel = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
