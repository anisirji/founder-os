import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { tasks } from '../../db/schema';
import { taskSchema } from './schemas';

const command = defineCommand({
  name: 'complete_task',
  description: 'Mark a task done (idempotent: completing a done task changes nothing).',
  input: z.object({ id: z.string() }),
  output: taskSchema,
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const task = ctx.getOrThrow(tasks, input.id);
    if (task.status === 'done') return task;
    return ctx.update(tasks, task.id, { status: 'done', completedAt: ctx.nowIso });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    complete_task: typeof command;
  }
}
