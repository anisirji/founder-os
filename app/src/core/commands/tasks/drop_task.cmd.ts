import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { tasks } from '../../db/schema';
import { taskSchema } from './schemas';

const command = defineCommand({
  name: 'drop_task',
  description: 'Drop a task (kept in history with status dropped).',
  input: z.object({ id: z.string() }),
  output: taskSchema,
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const task = ctx.getOrThrow(tasks, input.id);
    if (task.status === 'dropped') return task;
    return ctx.update(tasks, task.id, { status: 'dropped', completedAt: null });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    drop_task: typeof command;
  }
}
