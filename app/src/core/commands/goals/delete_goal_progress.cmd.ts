import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { goalProgress, goals } from '../../db/schema';
import { progressSchema } from './schemas';

const command = defineCommand({
  name: 'delete_goal_progress',
  description: 'Remove a progress entry from a goal (a numeric goal loses its value delta again).',
  input: z.object({ id: z.string() }),
  output: progressSchema,
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const row = ctx.getOrThrow(goalProgress, input.id);
    const goal = ctx.db.select().from(goals).where(eq(goals.id, row.goalId)).get();
    if (goal && !goal.deletedAt && goal.kind === 'numeric' && !row.indicatorId)
      ctx.update(goals, goal.id, { currentValue: goal.currentValue - row.valueDelta });
    return ctx.softDelete(goalProgress, row.id);
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    delete_goal_progress: typeof command;
  }
}
