/**
 * Review helpers: period ranges, the ONE deterministic suggested change (SPEC §12.6) and stored AI narration
 * (`reviews` rows). The numbers never come from AI; narration only interprets them.
 */
import { and, desc, eq, isNull } from 'drizzle-orm';
import { addLocalDays, localDateOf, localDayRange, weekdayOfLocalDate, type Range } from '../logic';
import type { Db } from '../db/client';
import { reviews } from '../db/schema';
import type { EstimateRow, GoalReportRow, PeriodMetrics, TimeReport } from './compute';

export type Period = 'day' | 'week';

export interface EvidenceRef {
  type:
    | 'interval'
    | 'block'
    | 'checkin'
    | 'session'
    | 'task'
    | 'goal'
    | 'goal_progress'
    | 'inbox_item'
    | 'review';
  id: string;
  label?: string;
}

export interface Suggestion {
  id: string;
  title: string;
  rationale: string;
  evidence: EvidenceRef[];
  apply_label?: string;
  command?: { name: 'set_preference' | 'apply_schedule'; input: unknown };
}

export interface ReviewClaim {
  id: string;
  text: string;
  evidence: EvidenceRef[];
}

export interface StoredReview {
  id: string;
  period: Period;
  start: string;
  end: string;
  ai_text: string | null;
  claims: ReviewClaim[];
  suggestion: Suggestion | null;
  generated_at: string;
  model: string | null;
}

/** Monday of the local week containing `date`. */
export function weekStartOf(date: string): string {
  const wd = weekdayOfLocalDate(date);
  return addLocalDays(date, -((wd + 6) % 7));
}

export function todayLocal(now: Date, tz: string): string {
  return localDateOf(now.toISOString(), tz);
}

export function periodRange(period: Period, start: string, tz: string): Range {
  const last = period === 'day' ? start : addLocalDays(start, 6);
  return { start_at: localDayRange(start, tz).start_at, end_at: localDayRange(last, tz).end_at };
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const take = <T>(xs: T[], n = 5) => xs.slice(0, n);

/**
 * The one suggested change, picked by fixed rules (first that applies):
 * 1. career share more than 5 points under `allocation.career_target` → a planning preference;
 * 2. tracking coverage under 85 % → a shorter check-in cadence;
 * 3. three or more deviation events → a daily buffer preference;
 * 4. a project whose estimates run ≥ 15 % over (n ≥ 5) → an estimate multiplier preference.
 * Every suggestion applies through `set_preference` (undoable) and links the records behind it.
 */
export function pickSuggestion(input: {
  report: Pick<TimeReport, 'metrics' | 'evidence' | 'deviations' | 'untracked_ranges' | 'days' | 'period'>;
  goals?: GoalReportRow[];
  estimates?: EstimateRow[];
  cadenceMinutes: number;
  projectName: (id: string | null) => string;
}): Suggestion | null {
  const m: PeriodMetrics = input.report.metrics;
  const target = m.career_target;
  if (m.career_share && m.career_share.value < target - 0.05) {
    const workDays = input.report.days.filter((d) => d.metrics.planned_work_min > 0);
    const avgPlanned = workDays.length
      ? workDays.reduce((s, d) => s + d.metrics.planned_work_min, 0) / workDays.length
      : 480;
    const perDay = Math.ceil((avgPlanned * target) / 15) * 15;
    const planned = m.planned_career_share;
    return {
      id: 'career-share',
      title: `Plan at least ${Math.floor(perDay / 60)}h ${perDay % 60 ? `${perDay % 60}m ` : ''}of career work each workday`,
      rationale:
        `Career was ${pct(m.career_share.value)} of recorded work against a ${pct(target)} target` +
        (planned ? `; the plan itself had ${pct(planned.value)} career time.` : '.') +
        ' Planning the career minutes first makes the target reachable.',
      evidence: take(input.report.evidence.block_ids).map((id) => ({ type: 'block' as const, id })),
      apply_label: 'Apply to planning',
      command: {
        name: 'set_preference',
        input: {
          key: 'planning.min_career_minutes_per_workday',
          value: perDay,
          source: 'ai_suggested',
          accepted: true,
        },
      },
    };
  }
  if (m.tracking_coverage && m.tracking_coverage.value < 0.85 && input.cadenceMinutes > 30) {
    const next = Math.max(30, input.cadenceMinutes - 30);
    return {
      id: 'coverage',
      title: `Check in every ${next} minutes`,
      rationale: `Tracking coverage was ${pct(m.tracking_coverage.value)}: ${Math.round(m.untracked_min)} planned minutes have no record. Shorter check-ins catch the gaps while you still remember them.`,
      evidence: take(input.report.untracked_ranges.flatMap((r) => r.block_ids)).map((id) => ({
        type: 'block' as const,
        id,
      })),
      apply_label: 'Apply',
      command: { name: 'set_preference', input: { key: 'checkin.cadence_minutes', value: next } },
    };
  }
  if (input.report.deviations.length >= 3) {
    const mins = Math.round(input.report.deviations.reduce((s, d) => s + d.minutes, 0));
    return {
      id: 'buffer',
      title: 'Keep a 30-minute buffer for interruptions each day',
      rationale: `${input.report.deviations.length} times (${mins} min in total) planned blocks were used for something else. A daily buffer keeps the plan honest.`,
      evidence: take(
        input.report.deviations.flatMap((d): EvidenceRef[] =>
          d.checkin_id
            ? [{ type: 'checkin' as const, id: d.checkin_id }]
            : [{ type: 'block' as const, id: d.block_id }],
        ),
      ),
      apply_label: 'Apply to planning',
      command: {
        name: 'set_preference',
        input: { key: 'planning.daily_buffer_minutes', value: 30, source: 'ai_suggested', accepted: true },
      },
    };
  }
  const over = (input.estimates ?? [])
    .filter((e) => e.available && e.ratio != null && e.ratio >= 1.15)
    .sort((a, b) => (b.ratio ?? 0) - (a.ratio ?? 0))[0];
  if (over && over.ratio != null) {
    const mult = Math.round(over.ratio * 100) / 100;
    return {
      id: 'estimates',
      title: `Plan ${input.projectName(over.project_id)} tasks ${Math.round((mult - 1) * 100)}% longer`,
      rationale: `${over.samples} finished ${input.projectName(over.project_id)} tasks took ${mult}× their estimates on average.`,
      evidence: take(over.task_ids).map((id) => ({ type: 'task' as const, id })),
      apply_label: 'Apply',
      command: {
        name: 'set_preference',
        input: {
          key: `estimates.multiplier.${over.project_id ?? 'none'}`,
          value: mult,
          source: 'ai_suggested',
          accepted: true,
        },
      },
    };
  }
  return null;
}

// ---------------------------------------------------------------- stored narration (reviews rows)

interface StoredMetrics {
  values?: unknown;
  suggestion?: Suggestion | null;
  model?: string | null;
}

/** evidence_refs are stored flat as "<claim index>|<type>:<id>" so claims can be rebuilt. */
export function encodeEvidence(claims: Array<{ evidence: EvidenceRef[] }>): string[] {
  return claims.flatMap((c, i) => c.evidence.map((e) => `${i}|${e.type}:${e.id}`));
}

export function decodeClaims(aiText: string | null, refs: string[] | null): ReviewClaim[] {
  if (!aiText) return [];
  const lines = aiText.split('\n').filter((l) => l.trim());
  return lines.map((text, i) => ({
    id: `c${i}`,
    text,
    evidence: (refs ?? [])
      .filter((r) => r.startsWith(`${i}|`))
      .map((r) => {
        const [type, ...id] = r.slice(r.indexOf('|') + 1).split(':');
        return { type: type as EvidenceRef['type'], id: id.join(':') };
      }),
  }));
}

export function readStoredReview(db: Db, period: Period, start: string): StoredReview | null {
  const row = db
    .select()
    .from(reviews)
    .where(and(eq(reviews.period, period), eq(reviews.start, start), isNull(reviews.deletedAt)))
    .orderBy(desc(reviews.updatedAt))
    .get();
  if (!row) return null;
  const meta = (row.metrics ?? {}) as StoredMetrics;
  return {
    id: row.id,
    period: row.period,
    start: row.start,
    end: row.end,
    ai_text: row.aiText,
    claims: decodeClaims(row.aiText, row.evidenceRefs),
    suggestion: meta.suggestion ?? null,
    generated_at: row.updatedAt,
    model: meta.model ?? null,
  };
}
