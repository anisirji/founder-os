import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { GOAL_KINDS, goalIndicators, goals, projects } from '../../db/schema';
import { goalStatus, goalWithIndicatorsSchema, indicatorInput, localDate, weeklyCommit } from './schemas';

const command = defineCommand({
  name: 'create_goal',
  description:
    'Create a goal: binary (done or not) or numeric (needs target_value), optional project, deadline, weekly commit minutes and leading indicators with weekly targets.',
  input: z.object({
    title: z.string().trim().min(1, 'Title is required').max(200),
    projectId: z.string().nullish(),
    outcomeDefinition: z.string().trim().max(2000).nullish(),
    kind: z.enum(GOAL_KINDS).default('binary'),
    targetValue: z.number().positive('Must be more than 0').nullish(),
    currentValue: z.number().optional(),
    unit: z.string().trim().max(40).nullish(),
    deadline: localDate.nullish(),
    weeklyCommitMinutes: weeklyCommit.nullish(),
    status: goalStatus.default('active'),
    indicators: z.array(indicatorInput).max(12).default([]),
  }),
  output: goalWithIndicatorsSchema,
  mutates: true,
  exposeToAi: true,
  exposeToMcp: true,
  run(ctx, input) {
    if (input.kind === 'numeric' && input.targetValue == null)
      throw new CommandError('validation_error', 'A numeric goal needs a target value', 'targetValue');
    if (input.projectId) ctx.getOrThrow(projects, input.projectId);
    const goal = ctx.insert(goals, {
      title: input.title,
      projectId: input.projectId ?? null,
      outcomeDefinition: input.outcomeDefinition || null,
      kind: input.kind,
      targetValue: input.kind === 'numeric' ? input.targetValue! : null,
      currentValue: input.currentValue ?? 0,
      unit: input.unit || null,
      deadline: input.deadline ?? null,
      weeklyCommitMinutes: input.weeklyCommitMinutes ?? null,
      status: input.status,
    });
    const indicators = input.indicators.map((i) =>
      ctx.insert(goalIndicators, { goalId: goal.id, name: i.name, weeklyTarget: i.weeklyTarget }),
    );
    return { ...goal, indicators };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    create_goal: typeof command;
  }
}
