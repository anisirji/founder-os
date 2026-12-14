import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { goalIndicators } from '../../db/schema';
import { indicatorSchema } from './schemas';

const command = defineCommand({
  name: 'delete_goal_indicator',
  description: 'Remove a leading indicator from a goal (its logged progress stays in history).',
  input: z.object({ id: z.string() }),
  output: indicatorSchema,
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const ind = ctx.getOrThrow(goalIndicators, input.id);
    return ctx.softDelete(goalIndicators, ind.id);
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    delete_goal_indicator: typeof command;
  }
}
