import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { timeReport as computeTimeReport } from '../../reports/compute';
import { loadReportData } from '../../reports/data';
import { periodRange, todayLocal, weekStartOf } from '../../reports/review';
import { getPreference } from '../../preferences/read';
import { localDate, timeReport } from './schemas';

/**
 * SPEC §9 time report for a local day or week: plan match, tracking coverage, untracked minutes, career share
 * against `allocation.career_target`, planned vs recorded per project and deviation events with evidence ids.
 */
const command = defineCommand({
  name: 'get_time_report',
  description:
    'Time report for a day or week: planned vs recorded minutes per project, plan match, tracking coverage, untracked minutes, career share vs target and deviation events (with record ids).',
  input: z.object({
    period: z.enum(['day', 'week']).default('day'),
    /** Local date (YYYY-MM-DD) in the period; default today. A week starts on the Monday of that date. */
    date: localDate.optional(),
  }),
  output: timeReport,
  mutates: false,
  exposeToAi: true,
  exposeToMcp: true,
  run(ctx, input) {
    const tz = getPreference(ctx.db, 'work.timezone');
    const careerTarget = getPreference(ctx.db, 'allocation.career_target');
    const date = input.date ?? todayLocal(ctx.now, tz);
    const start = input.period === 'week' ? weekStartOf(date) : date;
    const data = loadReportData(ctx.db, periodRange(input.period, start, tz), { history: false });
    return computeTimeReport(data, { period: input.period, start, tz, careerTarget });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_time_report: typeof command;
  }
}
