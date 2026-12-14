import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { goals } from '../../db/schema';
import { goalSchema, goalStatus } from './schemas';

const command = defineCommand({
  name: 'set_goal_status',
  description: 'Set a goal status: active, done, paused or dropped.',
  input: z.object({ id: z.string(), status: goalStatus }),
  output: goalSchema,
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const goal = ctx.getOrThrow(goals, input.id);
    return ctx.update(goals, goal.id, { status: input.status });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    set_goal_status: typeof command;
  }
}
