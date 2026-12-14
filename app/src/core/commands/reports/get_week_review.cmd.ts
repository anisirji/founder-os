import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { projects } from '../../db/schema';
import { addLocalDays } from '../../logic';
import { getPreference } from '../../preferences/read';
import { estimateRows, goalRows, timeReport, weekAllocation } from '../../reports/compute';
import { loadReportData } from '../../reports/data';
import { periodRange, pickSuggestion, readStoredReview, todayLocal, weekStartOf } from '../../reports/review';
import {
  allocationRow,
  estimateRow,
  goalRow,
  localDate,
  storedReview,
  suggestion,
  timeReport as timeReportSchema,
} from './schemas';

const ALLOCATION_WEEKS = 4;

/**
 * Weekly review data (SPEC §12.6): the week's time report, 60/40 allocation for the last 4 weeks, goal effort vs
 * result (active goals), estimate accuracy, the ONE deterministic suggestion and the stored AI narration, if any.
 * Also used for the daily review with `period: 'day'`.
 */
const command = defineCommand({
  name: 'get_week_review',
  description:
    'Weekly (or daily) review: metrics, per-day planned vs recorded, 60/40 allocation, goal effort vs result, estimate accuracy and one suggested change.',
  input: z.object({
    /** Any local date in the week (snapped to its Monday); default this week. For period day: that day. */
    start: localDate.optional(),
    period: z.enum(['day', 'week']).default('week'),
  }),
  output: z.object({
    period: z.enum(['day', 'week']),
    start: z.string(),
    end: z.string(),
    timezone: z.string(),
    career_target: z.number(),
    report: timeReportSchema,
    metrics: timeReportSchema.shape.metrics,
    allocation: z.array(allocationRow),
    goals: z.array(goalRow),
    estimates: z.array(estimateRow),
    suggestion: suggestion.nullable(),
    review: storedReview.nullable(),
  }),
  mutates: false,
  exposeToAi: true,
  run(ctx, input) {
    const tz = getPreference(ctx.db, 'work.timezone');
    const careerTarget = getPreference(ctx.db, 'allocation.career_target');
    const base = input.start ?? todayLocal(ctx.now, tz);
    const start = input.period === 'week' ? weekStartOf(base) : base;
    const weekStart = weekStartOf(start);
    const firstWeek = addLocalDays(weekStart, -7 * (ALLOCATION_WEEKS - 1));
    const range = periodRange(input.period, start, tz);
    const wide = { start_at: periodRange('week', firstWeek, tz).start_at, end_at: range.end_at };
    const data = loadReportData(ctx.db, wide);

    const report = timeReport(data, { period: input.period, start, tz, careerTarget });
    const weekRange = periodRange('week', weekStart, tz);
    const goals = goalRows(data, weekRange, tz);
    const estimates = estimateRows(data);
    const allocation = Array.from({ length: ALLOCATION_WEEKS }, (_, i) =>
      weekAllocation(data, addLocalDays(firstWeek, 7 * i), tz),
    );
    const names = new Map(
      ctx.db
        .select({ id: projects.id, name: projects.name })
        .from(projects)
        .all()
        .map((p) => [p.id, p.name]),
    );
    const stored = readStoredReview(ctx.db, input.period, start);
    const computed = pickSuggestion({
      report,
      goals,
      estimates,
      cadenceMinutes: getPreference(ctx.db, 'checkin.cadence_minutes'),
      projectName: (id) => (id ? (names.get(id) ?? 'project') : 'unassigned'),
    });
    return {
      period: input.period,
      start: report.start,
      end: report.end,
      timezone: tz,
      career_target: careerTarget,
      report,
      metrics: report.metrics,
      allocation,
      goals,
      estimates,
      suggestion: stored?.suggestion ?? computed,
      review: stored,
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_week_review: typeof command;
  }
}
