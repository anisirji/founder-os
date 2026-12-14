import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { GOAL_STATUSES } from '../../db/schema';
import { goalSummaries } from '../../goals/summary';
import { goalSummarySchema } from './schemas';

const command = defineCommand({
  name: 'list_goals',
  description:
    'List goals with their result (numeric current/target or binary done), leading indicators this week, effort this week vs weekly commit and open tasks.',
  input: z.object({
    status: z.enum([...GOAL_STATUSES, 'all']).default('active'),
    projectId: z.string().optional(),
  }),
  output: z.array(goalSummarySchema),
  mutates: false,
  exposeToAi: true,
  run(ctx, input) {
    return goalSummaries(ctx.db, ctx.nowIso, {
      statuses: input.status === 'all' ? undefined : [input.status],
      projectId: input.projectId,
    });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_goals: typeof command;
  }
}
