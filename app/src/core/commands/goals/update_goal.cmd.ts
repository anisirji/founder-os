import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { GOAL_KINDS, goals, projects } from '../../db/schema';
import { goalSchema, localDate, weeklyCommit } from './schemas';

const command = defineCommand({
  name: 'update_goal',
  description:
    'Change fields of a goal (title, project, outcome, kind, target, current value, unit, deadline, weekly commit); null clears an optional field.',
  input: z.object({
    id: z.string(),
    title: z.string().trim().min(1, 'Title is required').max(200).optional(),
    projectId: z.string().nullish(),
    outcomeDefinition: z.string().trim().max(2000).nullish(),
    kind: z.enum(GOAL_KINDS).optional(),
    targetValue: z.number().positive('Must be more than 0').nullish(),
    currentValue: z.number().optional(),
    unit: z.string().trim().max(40).nullish(),
    deadline: localDate.nullish(),
    weeklyCommitMinutes: weeklyCommit.nullish(),
  }),
  output: goalSchema,
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const goal = ctx.getOrThrow(goals, input.id);
    const patch: Partial<typeof goals.$inferInsert> = {};
    if (input.title !== undefined) patch.title = input.title;
    if (input.projectId !== undefined) {
      if (input.projectId) ctx.getOrThrow(projects, input.projectId);
      patch.projectId = input.projectId;
    }
    if (input.outcomeDefinition !== undefined) patch.outcomeDefinition = input.outcomeDefinition || null;
    if (input.kind !== undefined) patch.kind = input.kind;
    if (input.targetValue !== undefined) patch.targetValue = input.targetValue;
    if (input.currentValue !== undefined) patch.currentValue = input.currentValue;
    if (input.unit !== undefined) patch.unit = input.unit || null;
    if (input.deadline !== undefined) patch.deadline = input.deadline;
    if (input.weeklyCommitMinutes !== undefined) patch.weeklyCommitMinutes = input.weeklyCommitMinutes;
    const kind = patch.kind ?? goal.kind;
    const target = patch.targetValue !== undefined ? patch.targetValue : goal.targetValue;
    if (kind === 'numeric' && target == null)
      throw new CommandError('validation_error', 'A numeric goal needs a target value', 'targetValue');
    if (kind === 'binary') patch.targetValue = null;
    return ctx.update(goals, goal.id, patch);
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    update_goal: typeof command;
  }
}
