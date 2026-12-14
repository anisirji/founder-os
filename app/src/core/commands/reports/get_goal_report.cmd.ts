import { and, inArray, isNull, notInArray } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { tasks } from '../../db/schema';
import { addLocalDays } from '../../logic';
import { getPreference } from '../../preferences/read';
import { goalRows } from '../../reports/compute';
import { loadReportData } from '../../reports/data';
import { periodRange, todayLocal, weekStartOf } from '../../reports/review';
import { goalRow, localDate } from './schemas';

/** Goal effort vs weekly commit and goal result (numeric current/target or binary + indicators), with history. */
const command = defineCommand({
  name: 'get_goal_report',
  description:
    'Goal report: recorded effort this week vs weekly commitment, result (current/target or done + leading indicators) and weekly effort history.',
  input: z.object({
    goalId: z.string().optional(),
    /** Any date in the week to report; default this week. */
    weekStart: localDate.optional(),
    /** Weeks of effort history (sparkline). */
    weeks: z.number().int().min(1).max(26).default(6),
    includeInactive: z.boolean().default(false),
  }),
  output: z.object({
    week_start: z.string(),
    goals: z.array(
      goalRow.extend({
        open_task_count: z.number(),
        history: z.array(
          z.object({ week_start: z.string(), effort_min: z.number(), interval_ids: z.array(z.string()) }),
        ),
      }),
    ),
  }),
  mutates: false,
  exposeToAi: true,
  run(ctx, input) {
    const tz = getPreference(ctx.db, 'work.timezone');
    const week = weekStartOf(input.weekStart ?? todayLocal(ctx.now, tz));
    const first = addLocalDays(week, -7 * (input.weeks - 1));
    const wide = {
      start_at: periodRange('week', first, tz).start_at,
      end_at: periodRange('week', week, tz).end_at,
    };
    const data = loadReportData(ctx.db, wide, { history: false });
    const opts = input.goalId ? { goalIds: [input.goalId] } : { includeInactive: input.includeInactive };
    const current = goalRows(data, periodRange('week', week, tz), tz, opts);
    const ids = current.map((g) => g.goal_id);
    const open = ids.length
      ? ctx.db
          .select({ goalId: tasks.goalId })
          .from(tasks)
          .where(
            and(
              isNull(tasks.deletedAt),
              inArray(tasks.goalId, ids),
              notInArray(tasks.status, ['done', 'dropped']),
            ),
          )
          .all()
      : [];
    const history = Array.from({ length: input.weeks }, (_, i) => {
      const ws = addLocalDays(first, 7 * i);
      return { ws, rows: goalRows(data, periodRange('week', ws, tz), tz, { goalIds: ids }) };
    });
    return {
      week_start: week,
      goals: current.map((g) => ({
        ...g,
        open_task_count: open.filter((t) => t.goalId === g.goal_id).length,
        history: history.map((h) => {
          const r = h.rows.find((x) => x.goal_id === g.goal_id);
          return {
            week_start: h.ws,
            effort_min: r?.effort_min ?? 0,
            interval_ids: r ? [...r.via_task_interval_ids, ...r.via_project_interval_ids] : [],
          };
        }),
      })),
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_goal_report: typeof command;
  }
}
