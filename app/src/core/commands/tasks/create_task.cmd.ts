import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { goals, projects, tasks } from '../../db/schema';
import { upsertFtsDoc } from '../../db/fts';
import { estimate, isoInstant, priority, taskSchema, taskStatus, toUtcIso } from './schemas';

const command = defineCommand({
  name: 'create_task',
  description:
    'Create a task (title, optional project, goal, estimate in minutes, priority 1-4, due date-time, next action, done-when). Status parked puts it on the "Not now" list.',
  input: z.object({
    title: z.string().trim().min(1, 'Title is required').max(300),
    nextAction: z.string().trim().max(500).nullish(),
    doneWhen: z.string().trim().max(500).nullish(),
    projectId: z.string().nullish(),
    goalId: z.string().nullish(),
    estimateMin: estimate.nullish(),
    priority: priority.optional(),
    dueAt: isoInstant.nullish(),
    status: taskStatus.default('todo'),
    blocked: z.boolean().optional(),
    sourceInboxId: z.string().nullish(),
    sourceImportId: z.string().nullish(),
    completedAt: isoInstant.nullish(),
  }),
  output: taskSchema,
  mutates: true,
  exposeToAi: true,
  exposeToMcp: true,
  run(ctx, input) {
    let projectId = input.projectId ?? null;
    if (projectId) ctx.getOrThrow(projects, projectId);
    if (input.goalId) {
      const goal = ctx.getOrThrow(goals, input.goalId);
      if (projectId && goal.projectId && goal.projectId !== projectId)
        throw new CommandError('validation_error', 'The goal belongs to another project', 'goalId');
      projectId ??= goal.projectId;
    }
    const done = input.status === 'done';
    const row = ctx.insert(tasks, {
      title: input.title,
      nextAction: input.nextAction || null,
      doneWhen: input.doneWhen || null,
      projectId,
      goalId: input.goalId ?? null,
      estimateMin: input.estimateMin ?? null,
      priority: input.priority ?? 3,
      dueAt: toUtcIso(input.dueAt) ?? null,
      status: input.status,
      blocked: input.blocked ?? false,
      sourceInboxId: input.sourceInboxId ?? null,
      sourceImportId: input.sourceImportId ?? null,
      completedAt: done ? (toUtcIso(input.completedAt) ?? ctx.nowIso) : null,
    });
    upsertFtsDoc(
      ctx.db,
      'task',
      row.id,
      [row.title, row.nextAction, row.doneWhen].filter(Boolean).join('\n'),
    );
    return row;
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    create_task: typeof command;
  }
}
