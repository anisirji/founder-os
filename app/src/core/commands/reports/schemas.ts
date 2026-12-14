/** Shared Zod shapes for the report commands (outputs are snake_case, like the `@core/logic` metric outputs). */
import { z } from 'zod';

export const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

export const ratioValue = z
  .object({ num: z.number(), den: z.number(), value: z.number(), pct: z.number() })
  .nullable();

const range = z.object({ start_at: z.string(), end_at: z.string() });

export const periodMetrics = z.object({
  planned_work_min: z.number(),
  recorded_in_plan_min: z.number(),
  judged_in_plan_min: z.number(),
  matched_min: z.number(),
  untracked_min: z.number(),
  recorded_work_min: z.number(),
  unplanned_work_min: z.number(),
  career_min: z.number(),
  business_min: z.number(),
  unassigned_min: z.number(),
  tracking_coverage: ratioValue,
  plan_match: ratioValue,
  career_share: ratioValue,
  career_target: z.number(),
  meets_career_target: z.boolean().nullable(),
  planned_career_share: ratioValue,
  deviation_count: z.number(),
  deviation_min: z.number(),
  breaks_in_plan_min: z.number(),
  break_ran_over_min: z.number().nullable(),
});

export const deviation = z.object({
  id: z.string(),
  date: z.string(),
  start_at: z.string(),
  end_at: z.string(),
  minutes: z.number(),
  block_id: z.string(),
  planned: z.object({ title: z.string(), project_id: z.string().nullable(), task_id: z.string().nullable() }),
  recorded: z.array(
    z.object({
      project_id: z.string().nullable(),
      task_id: z.string().nullable(),
      label: z.string().nullable(),
      minutes: z.number(),
    }),
  ),
  reason: z.string().nullable(),
  checkin_id: z.string().nullable(),
  interval_ids: z.array(z.string()),
});

const evidence = z.object({
  block_ids: z.array(z.string()),
  interval_ids: z.array(z.string()),
  checkin_ids: z.array(z.string()),
});

export const dayReport = z.object({
  date: z.string(),
  range,
  metrics: periodMetrics,
  planned_by_project: z.record(z.string(), z.number()),
  recorded_by_project: z.record(z.string(), z.number()),
  deviations: z.array(deviation),
  untracked_ranges: z.array(range.extend({ block_ids: z.array(z.string()) })),
  evidence,
});

export const timeReport = dayReport.extend({
  period: z.enum(['day', 'week']),
  start: z.string(),
  end: z.string(),
  timezone: z.string(),
  days: z.array(dayReport),
});

export const goalRow = z.object({
  goal_id: z.string(),
  title: z.string(),
  project_id: z.string().nullable(),
  kind: z.enum(['binary', 'numeric']),
  status: z.enum(['active', 'done', 'paused', 'dropped']),
  deadline: z.string().nullable(),
  unit: z.string().nullable(),
  effort_min: z.number(),
  weekly_commit_minutes: z.number().nullable(),
  effort_ratio: z.number().nullable(),
  via_task_interval_ids: z.array(z.string()),
  via_project_interval_ids: z.array(z.string()),
  result: z.object({
    current: z.number().nullable(),
    target: z.number().nullable(),
    ratio: z.number().nullable(),
    done: z.boolean(),
    progress_ids: z.array(z.string()),
    indicators: z.array(
      z.object({
        indicator_id: z.string(),
        name: z.string(),
        weekly_target: z.number(),
        actual: z.number(),
        ratio: z.number().nullable(),
        progress_ids: z.array(z.string()),
      }),
    ),
  }),
});

export const estimateRow = z.object({
  project_id: z.string().nullable(),
  samples: z.number(),
  available: z.boolean(),
  ratio: z.number().nullable(),
  median_ratio: z.number().nullable(),
  total_actual_minutes: z.number(),
  total_estimate_minutes: z.number(),
  task_ids: z.array(z.string()),
});

export const allocationRow = z.object({
  week_start: z.string(),
  career_minutes: z.number(),
  business_minutes: z.number(),
  career_share: z.number().nullable(),
  interval_ids: z.array(z.string()),
});

export const evidenceRef = z.object({
  type: z.enum([
    'interval',
    'block',
    'checkin',
    'session',
    'task',
    'goal',
    'goal_progress',
    'inbox_item',
    'review',
  ]),
  id: z.string(),
  label: z.string().optional(),
});

/** The ONE suggested change of a review. `command` is applied through the bus by name. */
export const suggestion = z.object({
  id: z.string(),
  title: z.string(),
  rationale: z.string(),
  evidence: z.array(evidenceRef),
  apply_label: z.string().optional(),
  command: z.object({ name: z.enum(['set_preference', 'apply_schedule']), input: z.unknown() }).optional(),
});

export const storedReview = z.object({
  id: z.string(),
  period: z.enum(['day', 'week']),
  start: z.string(),
  end: z.string(),
  ai_text: z.string().nullable(),
  claims: z.array(z.object({ id: z.string(), text: z.string(), evidence: z.array(evidenceRef) })),
  suggestion: suggestion.nullable(),
  generated_at: z.string(),
  model: z.string().nullable(),
});

export type SuggestionOut = z.infer<typeof suggestion>;
export type EvidenceRefOut = z.infer<typeof evidenceRef>;
