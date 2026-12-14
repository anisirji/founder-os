import { and, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { goalIndicators, goalProgress, goals, tasks } from '../../db/schema';
import { goalActivity, goalSummaries, goalWeeklyEffort } from '../../goals/summary';
import { taskSchema } from '../tasks/schemas';
import { goalSummarySchema, progressSchema } from './schemas';

const command = defineCommand({
  name: 'get_goal',
  description:
    'One goal in detail: summary, progress log, effort per week (last 6 weeks), related recorded activity and all its tasks.',
  input: z.object({ id: z.string(), weeks: z.number().int().min(1).max(26).default(6) }),
  output: z.object({
    goal: goalSummarySchema,
    progress: z.array(progressSchema.extend({ indicatorName: z.string().nullable() })),
    weeklyEffort: z.array(z.object({ weekStart: z.string(), weekLabel: z.string(), minutes: z.number() })),
    activity: z.array(
      z.object({
        id: z.string(),
        startAt: z.string(),
        endAt: z.string(),
        projectId: z.string().nullable(),
        taskId: z.string().nullable(),
        label: z.string().nullable(),
        source: z.enum(['timer', 'confirmed', 'suggested', 'unknown']),
        minutes: z.number(),
      }),
    ),
    tasks: z.array(taskSchema),
  }),
  mutates: false,
  exposeToAi: true,
  run(ctx, input) {
    const goal = ctx.getOrThrow(goals, input.id);
    const [summary] = goalSummaries(ctx.db, ctx.nowIso, { ids: [goal.id] });
    const inds = new Map(
      ctx.db
        .select()
        .from(goalIndicators)
        .where(eq(goalIndicators.goalId, goal.id))
        .all()
        .map((i) => [i.id, i.name]),
    );
    const progress = ctx.db
      .select()
      .from(goalProgress)
      .where(and(eq(goalProgress.goalId, goal.id), isNull(goalProgress.deletedAt)))
      .orderBy(desc(goalProgress.date), desc(goalProgress.createdAt))
      .all()
      .map((p) => ({ ...p, indicatorName: p.indicatorId ? (inds.get(p.indicatorId) ?? null) : null }));
    return {
      goal: summary!,
      progress,
      weeklyEffort: goalWeeklyEffort(ctx.db, goal, ctx.nowIso, input.weeks),
      activity: goalActivity(ctx.db, goal, ctx.nowIso, 12, input.weeks),
      tasks: ctx.db
        .select()
        .from(tasks)
        .where(and(eq(tasks.goalId, goal.id), isNull(tasks.deletedAt)))
        .orderBy(tasks.status, tasks.priority, tasks.createdAt)
        .all(),
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_goal: typeof command;
  }
}
