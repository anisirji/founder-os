/**
 * Home greeting: "Good morning, Alex." (name from the `profile.name` preference; no name → "Good morning.")
 * + a one-line day summary computed locally from Today and the day's time report (no AI call).
 */
export function greetingFor(hour: number, name?: string | null): string {
  const part = hour < 5 ? 'evening' : hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
  const n = name?.trim();
  return n ? `Good ${part}, ${n}.` : `Good ${part}.`;
}

export function localHour(now: Date, tz: string | undefined): number {
  const h = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    hour12: false,
    ...(tz ? { timeZone: tz } : {}),
  }).format(now);
  return Number(h) % 24;
}

const fmt = (m: number) => {
  const r = Math.round(m);
  if (r < 60) return `${r}m`;
  return r % 60 ? `${Math.floor(r / 60)}h ${r % 60}m` : `${r / 60}h`;
};

export interface SummaryInput {
  outcomesOpen: number;
  outcomesDone: number;
  plannedMin: number;
  plannedCareerPct: number | null;
  careerTargetPct: number;
  untrackedMin: number;
  running: string | null;
}

export function daySummary(s: SummaryInput): string {
  const parts: string[] = [];
  const total = s.outcomesOpen + s.outcomesDone;
  if (total)
    parts.push(
      s.outcomesDone
        ? `${s.outcomesDone} of ${total} outcome${total === 1 ? '' : 's'} done`
        : `${total} outcome${total === 1 ? '' : 's'} today`,
    );
  if (s.plannedMin > 0) {
    parts.push(
      s.plannedCareerPct == null
        ? `${fmt(s.plannedMin)} planned`
        : `${fmt(s.plannedMin)} planned, ${Math.round(s.plannedCareerPct)}% career (target ${s.careerTargetPct}%)`,
    );
    parts.push(s.untrackedMin > 0 ? `${fmt(s.untrackedMin)} untracked so far` : 'nothing untracked so far');
  } else parts.push('nothing planned yet');
  if (s.running) parts.push(`now: ${s.running}`);
  const line = parts.join(' · ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}
