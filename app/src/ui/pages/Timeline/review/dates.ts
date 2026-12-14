/** Timezone-free local-date helpers for the renderer (no runtime imports from core). */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}

export function mondayOf(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const wd = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
  return addDays(date, -((wd + 6) % 7));
}

export function fmtRangeLabel(period: 'day' | 'week', start: string, end: string): string {
  const f = (s: string, opts: Intl.DateTimeFormatOptions) =>
    new Date(`${s}T12:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', ...opts });
  if (period === 'day') return f(start, { weekday: 'long', day: 'numeric', month: 'long' });
  return `${f(start, { day: 'numeric', month: 'short' })} – ${f(end, { day: 'numeric', month: 'short', year: 'numeric' })}`;
}
