import { isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { goals, projects } from '../../db/schema';
import { triageTask } from '../../tasks/triage';
import { isoInstant } from './schemas';

const command = defineCommand({
  name: 'triage_task',
  description:
    'Decision hint for a new task: deadline or interview → prioritise; supports income or an active mission → schedule; otherwise → park.',
  input: z.object({
    title: z.string().trim().min(1, 'Title is required').max(300),
    dueAt: isoInstant.nullish(),
    projectId: z.string().nullish(),
    goalId: z.string().nullish(),
  }),
  output: z.object({
    decision: z.enum(['prioritise', 'schedule', 'park']),
    reason: z.string(),
  }),
  mutates: false,
  exposeToAi: true,
  run(ctx, input) {
    return triageTask(input, {
      now: ctx.now,
      projects: ctx.db.select().from(projects).where(isNull(projects.deletedAt)).all(),
      goals: ctx.db.select().from(goals).where(isNull(goals.deletedAt)).all(),
    });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    triage_task: typeof command;
  }
}
