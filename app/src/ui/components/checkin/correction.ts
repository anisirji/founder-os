import type { CorrectionInterval } from '../../types';

/** Pure helpers for the Correct form. Times are ISO strings; arithmetic is in epoch ms. */

const MIN = 60_000;

export function minutesBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / MIN);
}

let keySeq = 0;
export function newKey(): string {
  keySeq += 1;
  return `iv-${keySeq}`;
}

/** Split an interval in two at its midpoint, snapped to 5 minutes. Returns the original list if too short. */
export function splitInterval(
  list: CorrectionInterval[],
  key: string,
  makeKey: () => string = newKey,
): CorrectionInterval[] {
  const i = list.findIndex((x) => x.key === key);
  const iv = list[i];
  if (!iv) return list;
  const s = Date.parse(iv.start);
  const e = Date.parse(iv.end);
  if (e - s < 10 * MIN) return list;
  let mid = s + (e - s) / 2;
  mid = Math.round(mid / (5 * MIN)) * 5 * MIN;
  if (mid <= s || mid >= e) mid = s + (e - s) / 2;
  const midIso = new Date(mid).toISOString();
  const first = { ...iv, end: midIso };
  const second: CorrectionInterval = { ...iv, key: makeKey(), start: midIso, taskId: null, label: '' };
  return [...list.slice(0, i), first, second, ...list.slice(i + 1)];
}

export interface CorrectionIssue {
  key?: string;
  message: string;
}

export interface CorrectionSummary {
  issues: CorrectionIssue[];
  assignedMin: number;
  unassignedMin: number;
  totalMin: number;
}

/** Validate intervals against the period: inside bounds, start < end, no overlaps, project chosen for work. */
export function validateIntervals(
  periodStart: string,
  periodEnd: string,
  list: CorrectionInterval[],
): CorrectionSummary {
  const ps = Date.parse(periodStart);
  const pe = Date.parse(periodEnd);
  const issues: CorrectionIssue[] = [];
  const sorted = [...list].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  let assigned = 0;
  let prevEnd = -Infinity;
  for (const iv of sorted) {
    const s = Date.parse(iv.start);
    const e = Date.parse(iv.end);
    if (!(e > s)) {
      issues.push({ key: iv.key, message: 'End must be after start.' });
      continue;
    }
    if (s < ps || e > pe) issues.push({ key: iv.key, message: 'Outside the check-in period.' });
    if (s < prevEnd) issues.push({ key: iv.key, message: 'Overlaps the interval before it.' });
    if (iv.isWork && !iv.projectId) issues.push({ key: iv.key, message: 'Pick a project.' });
    // count only time not already covered by an earlier interval (overlaps must not double-count)
    assigned += Math.max(0, Math.min(e, pe) - Math.max(s, ps, prevEnd));
    prevEnd = Math.max(prevEnd, e);
  }
  const total = Math.max(0, pe - ps);
  const assignedMin = Math.round(Math.min(assigned, total) / MIN);
  const totalMin = Math.round(total / MIN);
  return { issues, assignedMin, totalMin, unassignedMin: Math.max(0, totalMin - assignedMin) };
}

/** "HH:mm" in local time for an ISO string */
export function toTimeInput(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Replace the local time of `baseIso` with "HH:mm"; keeps the date of the period start. */
export function fromTimeInput(baseIso: string, hhmm: string): string {
  const d = new Date(baseIso);
  const [h, m] = hhmm.split(':').map(Number);
  d.setHours(h ?? 0, m ?? 0, 0, 0);
  return d.toISOString();
}
