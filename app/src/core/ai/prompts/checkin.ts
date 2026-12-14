import { z } from 'zod';
import { CORE_RULES } from './rules.js';

export interface CheckinPeriod {
  /** ISO instants */
  start: string;
  end: string;
}

/**
 * Schema for interpreting a free-text / voice check-in answer into intervals.
 * Refinements (checked by Zod, repaired once by the provider): intervals inside the period,
 * start < end, no overlaps, project from the known list.
 */
export function makeCheckinSchema(period: CheckinPeriod, projectNames: string[] = []) {
  const pStart = Date.parse(period.start);
  const pEnd = Date.parse(period.end);
  const project =
    projectNames.length > 0
      ? z.enum(projectNames as [string, ...string[]]).nullable()
      : z.string().nullable();
  // Allow one minute of slack for rounding.
  const SLACK = 60_000;

  return z
    .object({
      intervals: z.array(
        z.object({
          start: z.string().describe('ISO 8601 with offset, inside the check-in period.'),
          end: z.string().describe('ISO 8601 with offset, after start.'),
          project: project.describe('Project name from the context, or null if not work / unclear.'),
          task: z
            .string()
            .nullable()
            .describe('Task id from the context if it matches, else a short task title, else null.'),
          label: z.string().describe("Short label of what was done, in the user's words."),
          is_work: z.boolean().describe('false for breaks, meals, personal time.'),
        }),
      ),
      reason: z
        .string()
        .describe('One sentence: why the time differed from the plan, if it did; else "followed plan".'),
      next_intent: z.string().nullable().describe('What the user says they will do next, if stated.'),
    })
    .superRefine((v, ctx) => {
      const spans: Array<[number, number, number]> = [];
      v.intervals.forEach((iv, i) => {
        const s = Date.parse(iv.start);
        const e = Date.parse(iv.end);
        if (Number.isNaN(s) || Number.isNaN(e)) {
          ctx.addIssue({
            code: 'custom',
            path: ['intervals', i],
            message: 'start/end must be ISO 8601 date-times',
          });
          return;
        }
        if (e <= s)
          ctx.addIssue({ code: 'custom', path: ['intervals', i, 'end'], message: 'end must be after start' });
        if (s < pStart - SLACK || e > pEnd + SLACK) {
          ctx.addIssue({
            code: 'custom',
            path: ['intervals', i],
            message: `interval must lie inside the period ${period.start} - ${period.end}`,
          });
        }
        spans.push([s, e, i]);
      });
      spans.sort((a, b) => a[0] - b[0]);
      for (let k = 1; k < spans.length; k++) {
        const prev = spans[k - 1]!;
        const cur = spans[k]!;
        if (cur[0] < prev[1] - SLACK) {
          ctx.addIssue({
            code: 'custom',
            path: ['intervals', cur[2]],
            message: `overlaps interval ${prev[2]}`,
          });
        }
      }
    });
}

export type CheckinInterpretation = z.infer<ReturnType<typeof makeCheckinSchema>>;

export const CHECKIN_SYSTEM = `${CORE_RULES}

Task: the user answered an hourly check-in in their own words (typed or voice). Turn the answer into time intervals for the check-in period.
- Cover only time the answer actually describes. Leave the rest uncovered (code marks it untracked); do not stretch intervals to fill the period.
- If the answer says "same as planned" / "yes", use the planned block(s) for the period.
- Vague durations ("most of the hour", "a bit") → best estimate, rounded to 5 minutes.
- Breaks, lunch and personal time are intervals with is_work=false and project=null.
- Intervals must not overlap and must stay inside the period.
- The user confirms the result before it is saved.`;

export interface CheckinInputArgs {
  context: string;
  period: CheckinPeriod;
  /** Planned block(s) overlapping the period, as text. */
  planned: string;
  /** Timer-recorded minutes in the period, computed by code. */
  recordedSummary?: string;
  answer: string;
}

export function buildCheckinInput(a: CheckinInputArgs): string {
  return [
    a.context,
    `<checkin_period start="${a.period.start}" end="${a.period.end}" />`,
    `<planned>\n${a.planned || '(nothing planned)'}\n</planned>`,
    a.recordedSummary ? `<recorded_by_timer>\n${a.recordedSummary}\n</recorded_by_timer>` : '',
    `<answer>\n${a.answer.trim()}\n</answer>`,
    'Interpret the answer.',
  ]
    .filter(Boolean)
    .join('\n\n');
}
