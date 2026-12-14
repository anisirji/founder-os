import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { goalIndicators, goals } from '../../db/schema';
import { indicatorInput, indicatorSchema } from './schemas';

const command = defineCommand({
  name: 'add_goal_indicator',
  description: 'Add a leading indicator with a weekly target to a goal (e.g. "Applications", 50 per week).',
  input: indicatorInput.extend({ goalId: z.string() }),
  output: indicatorSchema,
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const goal = ctx.getOrThrow(goals, input.goalId);
    return ctx.insert(goalIndicators, {
      goalId: goal.id,
      name: input.name,
      weeklyTarget: input.weeklyTarget,
    });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    add_goal_indicator: typeof command;
  }
}
