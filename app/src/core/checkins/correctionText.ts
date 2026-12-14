import { localDateOf, toIso, toMs, zonedToUtc, type IsoUtc, type Range } from '../logic';

/**
 * Deterministic parser for simple check-in corrections such as
 *   "11:45–12:15 Learning hotfix"  ·  "2-3pm Side project calls, 3–3:30 break"
 * Every comma/semicolon/newline separated part must hold one time range; anything less regular
 * ("Lunch, then DDIA except when a parent called") returns null and goes to AI interpretation
 * (agent C's `interpret_checkin`). Times are local wall times in `timezone`; 12-hour times without
 * am/pm are resolved to the reading that falls in or nearest to the check-in period.
 */

export interface ParsedCorrection {
  start_at: IsoUtc;
  end_at: IsoUtc;
  project_id: string | null;
  label: string;
  is_work: boolean;
}

export interface CorrectionContext {
  period: Range;
  timezone: string;
  projects: { id: string; name: string }[];
}

const RANGE_RE =
  /(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\s*(?:-|–|—|to|until)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?/i;
const NOT_WORK_RE = /\b(break|lunch|dinner|breakfast|rest|nap|not working|off)\b/i;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

function candidates(h: number, m: number, ampm: string | undefined): number[] {
  if (h > 23 || m > 59) return [];
  if (ampm) {
    if (h < 1 || h > 12) return [];
    const base = h % 12;
    return [(ampm.toLowerCase() === 'pm' ? base + 12 : base) * 60 + m];
  }
  if (h >= 13 || h === 0) return [h * 60 + m];
  return h === 12 ? [12 * 60 + m, m] : [h * 60 + m, (h + 12) * 60 + m];
}

export function parseCorrectionText(text: string, ctx: CorrectionContext): ParsedCorrection[] | null {
  const parts = text
    .split(/[,;\n]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (!parts.length) return null;
  const pS = toMs(ctx.period.start_at);
  const pE = toMs(ctx.period.end_at);
  const dates = [
    ...new Set([
      localDateOf(ctx.period.start_at, ctx.timezone),
      localDateOf(ctx.period.end_at, ctx.timezone),
    ]),
  ];
  const instants = (mins: number[]) =>
    dates
      .flatMap((d) => mins.map((mm) => zonedToUtc(d, mm, ctx.timezone, true)).filter((x): x is string => !!x))
      .map(toMs);
  // distance of an instant from the period (0 inside)
  const dist = (t: number) => (t < pS ? pS - t : t > pE ? t - pE : 0);

  const out: ParsedCorrection[] = [];
  for (const part of parts) {
    const m = RANGE_RE.exec(part);
    if (!m) return null;
    const endAmpm = m[6];
    const startAmpm = m[3] ?? (endAmpm && Number(m[1]) <= Number(m[4]) ? endAmpm : undefined);
    const starts = instants(candidates(Number(m[1]), Number(m[2] ?? 0), startAmpm));
    const ends = instants(candidates(Number(m[4]), Number(m[5] ?? 0), endAmpm));
    let best: { s: number; e: number; score: number } | null = null;
    for (const s of starts)
      for (const e of ends) {
        if (e <= s || e - s > 12 * 3600_000) continue;
        const score = dist(s) + dist(e) + (e - s) / 1000; // prefer inside the period, then shortest
        if (!best || score < best.score) best = { s, e, score };
      }
    if (!best) return null;
    const rest = (part.slice(0, m.index) + ' ' + part.slice(m.index + m[0].length))
      .replace(/\s+/g, ' ')
      .trim();
    const project = [...ctx.projects]
      .sort((a, b) => b.name.length - a.name.length)
      .find((p) => norm(rest).includes(norm(p.name)) && norm(p.name).length > 0);
    let label = rest;
    if (project) {
      const re = new RegExp(project.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*'), 'i');
      label = label.replace(re, ' ').replace(/\s+/g, ' ').trim();
    }
    label = label.replace(/^[-–—:·]+|[-–—:·]+$/g, '').trim();
    out.push({
      start_at: toIso(best.s),
      end_at: toIso(best.e),
      project_id: project?.id ?? null,
      label: label || project?.name || 'Correction',
      is_work: !NOT_WORK_RE.test(rest),
    });
  }
  return out;
}
