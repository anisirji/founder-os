import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { tasks } from '../../db/schema';
import { taskSchema } from './schemas';

const command = defineCommand({
  name: 'park_task',
  description: 'Park a task on the "Not now" list (reviewed on Saturday).',
  input: z.object({ id: z.string() }),
  output: taskSchema,
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const task = ctx.getOrThrow(tasks, input.id);
    if (task.status === 'parked') return task;
    return ctx.update(tasks, task.id, { status: 'parked', completedAt: null });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    park_task: typeof command;
  }
}
