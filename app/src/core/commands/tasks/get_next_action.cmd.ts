import { and, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { goals, tasks } from '../../db/schema';
import { goalSummaries } from '../../goals/summary';
import { toLogicGoal, toLogicTask } from '../../goals/rows';
import { rankTasks } from '../../logic';

const scored = z.object({
  taskId: z.string(),
  title: z.string(),
  projectId: z.string().nullable(),
  goalId: z.string().nullable(),
  estimateMin: z.number().nullable(),
  dueAt: z.string().nullable(),
  score: z.number(),
  terms: z.object({
    deadlineUrgency: z.number(),
    goalWeight: z.number(),
    fitsFreeTime: z.number(),
    ageDaysNorm: z.number(),
    blocked: z.number(),
  }),
});

const command = defineCommand({
  name: 'get_next_action',
  description:
    'Suggest the next task by the deterministic score 4·deadline urgency + 3·goal weight + 2·fits free time + 1·age − 2·blocked (SPEC §13).',
  input: z.object({
    /** length of the free slot available now, in minutes (unknown → neutral) */
    freeMinutes: z.number().int().min(0).nullish(),
    projectId: z.string().optional(),
    limit: z.number().int().min(1).max(50).default(5),
  }),
  output: z.object({
    suggestion: scored.nullable(),
    ranked: z.array(scored),
    /** one-sentence AI reason; filled by the AI layer when available (null offline) */
    reason: z.string().nullable(),
  }),
  mutates: false,
  exposeToAi: true,
  run(ctx, input) {
    const rows = ctx.db
      .select()
      .from(tasks)
      .where(and(isNull(tasks.deletedAt), inArray(tasks.status, ['todo', 'doing'])))
      .all()
      .filter((t) => !input.projectId || t.projectId === input.projectId);
    const activeGoals = ctx.db.select().from(goals).where(isNull(goals.deletedAt)).all();
    const effort = Object.fromEntries(
      goalSummaries(ctx.db, ctx.nowIso, { statuses: ['active'] }).map((g) => [g.id, g.effortMinutes]),
    );
    const ranked = rankTasks(rows.map(toLogicTask), {
      now: ctx.nowIso,
      goals: activeGoals.map(toLogicGoal),
      goalEffortMinutes: effort,
      freeMinutes: input.freeMinutes ?? null,
    })
      .slice(0, input.limit)
      .map((s) => ({
        taskId: s.task_id,
        title: s.task.title,
        projectId: s.task.project_id,
        goalId: s.task.goal_id ?? null,
        estimateMin: s.task.estimate_min ?? null,
        dueAt: s.task.due_at ?? null,
        score: s.score,
        terms: {
          deadlineUrgency: s.terms.deadline_urgency,
          goalWeight: s.terms.goal_weight,
          fitsFreeTime: s.terms.fits_free_time,
          ageDaysNorm: s.terms.age_days_norm,
          blocked: s.terms.blocked,
        },
      }));
    return { suggestion: ranked[0] ?? null, ranked, reason: null };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_next_action: typeof command;
  }
}
