import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { tasks } from '../../db/schema';
import { taskSchema } from './schemas';

const command = defineCommand({
  name: 'reopen_task',
  description: 'Reopen a done, dropped or parked task (status back to todo).',
  input: z.object({ id: z.string() }),
  output: taskSchema,
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const task = ctx.getOrThrow(tasks, input.id);
    if (task.status === 'todo') return task;
    return ctx.update(tasks, task.id, { status: 'todo', completedAt: null });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    reopen_task: typeof command;
  }
}
