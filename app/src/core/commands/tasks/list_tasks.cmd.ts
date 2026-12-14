import { and, asc, eq, inArray, isNull, like, or, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { TASK_STATUSES, tasks } from '../../db/schema';
import { taskSchema } from './schemas';

const OPEN = ['inbox', 'todo', 'doing'] as const;

const command = defineCommand({
  name: 'list_tasks',
  description:
    'List tasks. status "open" (default) = inbox/todo/doing, "parked" = the Not now list, "all" = every status; filter by project, goal or text.',
  input: z.object({
    status: z.enum([...TASK_STATUSES, 'open', 'all']).default('open'),
    projectId: z.string().optional(),
    goalId: z.string().optional(),
    search: z.string().trim().max(200).optional(),
    limit: z.number().int().min(1).max(1000).default(500),
  }),
  output: z.array(taskSchema),
  mutates: false,
  exposeToAi: true,
  run(ctx, input) {
    const where: SQL[] = [isNull(tasks.deletedAt)];
    if (input.status === 'open') where.push(inArray(tasks.status, [...OPEN]));
    else if (input.status !== 'all') where.push(eq(tasks.status, input.status));
    if (input.projectId) where.push(eq(tasks.projectId, input.projectId));
    if (input.goalId) where.push(eq(tasks.goalId, input.goalId));
    if (input.search) {
      const q = `%${input.search.replace(/[%_]/g, '')}%`;
      where.push(or(like(tasks.title, q), like(tasks.nextAction, q))!);
    }
    return ctx.db
      .select()
      .from(tasks)
      .where(and(...where))
      .orderBy(asc(tasks.priority), asc(tasks.dueAt), asc(tasks.createdAt), asc(tasks.id))
      .limit(input.limit)
      .all();
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_tasks: typeof command;
  }
}
