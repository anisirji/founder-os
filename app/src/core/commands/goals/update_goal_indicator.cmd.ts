import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { goalIndicators } from '../../db/schema';
import { indicatorSchema } from './schemas';

const command = defineCommand({
  name: 'update_goal_indicator',
  description: 'Rename a leading indicator or change its weekly target.',
  input: z.object({
    id: z.string(),
    name: z.string().trim().min(1, 'Name is required').max(80).optional(),
    weeklyTarget: z.number().min(0, 'Must be 0 or more').optional(),
  }),
  output: indicatorSchema,
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const ind = ctx.getOrThrow(goalIndicators, input.id);
    const patch: Partial<typeof goalIndicators.$inferInsert> = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.weeklyTarget !== undefined) patch.weeklyTarget = input.weeklyTarget;
    return ctx.update(goalIndicators, ind.id, patch);
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    update_goal_indicator: typeof command;
  }
}
