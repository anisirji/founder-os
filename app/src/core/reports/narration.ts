/**
 * AI narration of a review (SPEC §12.6, §6.2): code computes every number, the model writes at most 5 sentences,
 * each citing evidence ids from a list built here, plus exactly one suggestion. Evidence ids are typed record refs
 * (`block:<id>`, `checkin:<id>`, `goal:<id>`, …) so every claim links back to a record; `metric:*` ids cite a number.
 */
import { newId } from '../db/ids';
import type { Db } from '../db/client';
import { aiSettingsFromApp, aiUsageLogger } from '../ai/appAdapter';
import { createAiProvider, type AiDeps } from '../ai/factory';
import {
  REVIEW_SYSTEM,
  buildReviewInput,
  makeReviewSchema,
  type ReviewEvidence,
  type ReviewMetricsInput,
  type ReviewNarration,
} from '../ai/prompts/review';
import type { GoalReportRow, TimeReport } from './compute';
import type { EvidenceRef, Suggestion } from './review';

export const NARRATION_COMMANDS = ['set_preference'];

export type Narrator = (
  db: Db,
  input: ReviewMetricsInput,
  allowedCommands: string[],
) => Promise<ReviewNarration>;

let override: Narrator | null = null;
/** Test seam: replace the provider call. */
export function setNarrator(fn: Narrator | null): void {
  override = fn;
}

let aiDeps: AiDeps = {};
export function setNarrationAiDeps(deps: AiDeps): void {
  aiDeps = deps;
}

const defaultNarrator: Narrator = async (db, input, allowed) => {
  const provider = createAiProvider(aiSettingsFromApp(db), { logUsage: aiUsageLogger(db), ...aiDeps });
  const res = await provider.structured(
    {
      system: REVIEW_SYSTEM,
      input: buildReviewInput(input),
      schema: makeReviewSchema(
        input.evidence.map((e) => e.id),
        allowed,
      ),
      schemaName: 'review',
      purpose: 'review',
    },
    { purpose: 'review', mode: 'manual', requestId: newId() },
  );
  return res.value;
};

export const narrate: Narrator = (db, input, allowed) => (override ?? defaultNarrator)(db, input, allowed);

const mins = (m: number) => `${Math.floor(m / 60)}h${String(Math.round(m % 60)).padStart(2, '0')}m`;
const pct = (r: { value: number } | null) => (r ? `${Math.round(r.value * 100)}%` : 'n/a');

/** The facts the narrator may cite (≤ ~40), each with a typed record id. */
export function buildNarrationInput(
  report: TimeReport,
  goals: GoalReportRow[],
  projectName: (id: string | null) => string,
): ReviewMetricsInput {
  const m = report.metrics;
  const evidence: ReviewEvidence[] = [
    {
      id: 'metric:plan_match',
      fact: `Plan match ${pct(m.plan_match)} (${mins(m.matched_min)} of ${mins(m.judged_in_plan_min)} recorded inside planned blocks matched the plan)`,
    },
    {
      id: 'metric:coverage',
      fact: `Tracking coverage ${pct(m.tracking_coverage)} (${mins(m.recorded_in_plan_min)} recorded of ${mins(m.planned_work_min)} planned)`,
    },
    { id: 'metric:untracked', fact: `Untracked ${mins(m.untracked_min)} of planned work` },
    {
      id: 'metric:career_share',
      fact: `Career share ${pct(m.career_share)} of ${mins(m.recorded_work_min)} recorded work; target ${Math.round(m.career_target * 100)}%; planned career share ${pct(m.planned_career_share)}`,
    },
  ];
  if (report.period === 'week')
    for (const d of report.days) {
      if (!d.metrics.planned_work_min && !d.metrics.recorded_work_min) continue;
      const first = d.evidence.block_ids[0] ?? d.evidence.interval_ids[0];
      if (!first) continue;
      evidence.push({
        id: `${d.evidence.block_ids[0] ? 'block' : 'interval'}:${first}`,
        fact: `${d.date}: planned ${mins(d.metrics.planned_work_min)}, recorded work ${mins(d.metrics.recorded_work_min)}, coverage ${pct(d.metrics.tracking_coverage)}, plan match ${pct(d.metrics.plan_match)}, career ${pct(d.metrics.career_share)}`,
      });
    }
  for (const d of report.deviations.slice(0, 12)) {
    const rec = d.recorded[0];
    evidence.push({
      id: `block:${d.block_id}`,
      fact: `${d.start_at.slice(0, 16)}Z: planned "${d.planned.title}" (${projectName(d.planned.project_id)}) but ${mins(d.minutes)} went to ${rec?.label ?? projectName(rec?.project_id ?? null)}`,
    });
    if (d.checkin_id && d.reason)
      evidence.push({ id: `checkin:${d.checkin_id}`, fact: `Check-in said: "${d.reason.slice(0, 160)}"` });
  }
  for (const g of goals.slice(0, 10))
    evidence.push({
      id: `goal:${g.goal_id}`,
      fact: `Goal "${g.title}": effort ${mins(g.effort_min)}${g.weekly_commit_minutes ? ` vs ${mins(g.weekly_commit_minutes)} committed` : ''}; result ${
        g.kind === 'numeric'
          ? `${g.result.current ?? 0}/${g.result.target ?? '?'}`
          : g.result.done
            ? 'done'
            : g.result.indicators.map((i) => `${i.name} ${i.actual}/${i.weekly_target}`).join(', ') || 'open'
      }`,
    });
  const unique = [...new Map(evidence.map((e) => [e.id, e])).values()];
  return {
    period: report.period,
    start: report.start,
    end: report.end,
    metrics: {
      plan_match_pct: m.plan_match?.pct ?? null,
      coverage_pct: m.tracking_coverage?.pct ?? null,
      career_share_pct: m.career_share?.pct ?? null,
      career_target_pct: Math.round(m.career_target * 100),
      planned_work_min: m.planned_work_min,
      recorded_work_min: m.recorded_work_min,
      untracked_min: m.untracked_min,
      deviation_count: m.deviation_count,
    },
    evidence: unique,
  };
}

const RECORD_TYPES = new Set([
  'interval',
  'block',
  'checkin',
  'session',
  'task',
  'goal',
  'goal_progress',
  'inbox_item',
  'review',
]);

export function toRefs(ids: string[]): EvidenceRef[] {
  return ids.flatMap((raw) => {
    const i = raw.indexOf(':');
    const type = raw.slice(0, i);
    return RECORD_TYPES.has(type) ? [{ type: type as EvidenceRef['type'], id: raw.slice(i + 1) }] : [];
  });
}

/** Narration → claims + (optional) suggestion with an Apply command. */
export function mapNarration(n: ReviewNarration): {
  claims: Array<{ text: string; evidence: EvidenceRef[] }>;
  suggestion: Suggestion | null;
} {
  const claims = n.summary.slice(0, 5).map((s) => ({ text: s.text, evidence: toRefs(s.evidence_ids) }));
  const a = n.suggestion.action;
  let input: unknown = null;
  if (a) {
    try {
      input = JSON.parse(a.input_json);
    } catch {
      input = null;
    }
  }
  const suggestion: Suggestion | null =
    a && input && typeof input === 'object'
      ? {
          id: 'ai',
          title: n.suggestion.text,
          rationale: 'Suggested by the AI review from the numbers above.',
          evidence: toRefs(n.suggestion.evidence_ids),
          apply_label: 'Apply',
          command: { name: a.command as 'set_preference', input },
        }
      : null;
  return { claims, suggestion };
}
