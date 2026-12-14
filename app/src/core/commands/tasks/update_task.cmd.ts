import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { goals, projects, tasks } from '../../db/schema';
import { upsertFtsDoc } from '../../db/fts';
import { estimate, isoInstant, priority, taskSchema, taskStatus, toUtcIso } from './schemas';

const command = defineCommand({
  name: 'update_task',
  description:
    'Change fields of a task; omitted fields stay as they are and null clears an optional field. Status done stamps completed_at.',
  input: z.object({
    id: z.string(),
    title: z.string().trim().min(1, 'Title is required').max(300).optional(),
    nextAction: z.string().trim().max(500).nullish(),
    doneWhen: z.string().trim().max(500).nullish(),
    projectId: z.string().nullish(),
    goalId: z.string().nullish(),
    estimateMin: estimate.nullish(),
    priority: priority.optional(),
    dueAt: isoInstant.nullish(),
    status: taskStatus.optional(),
    blocked: z.boolean().optional(),
  }),
  output: taskSchema,
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const task = ctx.getOrThrow(tasks, input.id);
    const patch: Partial<typeof tasks.$inferInsert> = {};
    if (input.title !== undefined) patch.title = input.title;
    if (input.nextAction !== undefined) patch.nextAction = input.nextAction || null;
    if (input.doneWhen !== undefined) patch.doneWhen = input.doneWhen || null;
    if (input.projectId !== undefined) {
      if (input.projectId) ctx.getOrThrow(projects, input.projectId);
      patch.projectId = input.projectId;
    }
    if (input.goalId !== undefined) {
      if (input.goalId) {
        const goal = ctx.getOrThrow(goals, input.goalId);
        const projectId = patch.projectId !== undefined ? patch.projectId : task.projectId;
        if (projectId && goal.projectId && goal.projectId !== projectId)
          throw new CommandError('validation_error', 'The goal belongs to another project', 'goalId');
        if (!projectId && goal.projectId) patch.projectId = goal.projectId;
      }
      patch.goalId = input.goalId;
    }
    if (input.estimateMin !== undefined) patch.estimateMin = input.estimateMin;
    if (input.priority !== undefined) patch.priority = input.priority;
    if (input.dueAt !== undefined) patch.dueAt = toUtcIso(input.dueAt) ?? null;
    if (input.blocked !== undefined) patch.blocked = input.blocked;
    if (input.status !== undefined && input.status !== task.status) {
      patch.status = input.status;
      patch.completedAt = input.status === 'done' ? ctx.nowIso : null;
    }
    const row = ctx.update(tasks, task.id, patch);
    if (patch.title !== undefined || patch.nextAction !== undefined || patch.doneWhen !== undefined)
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
    update_task: typeof command;
  }
}
