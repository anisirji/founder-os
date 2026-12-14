import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { projects } from '../../db/schema';
import { focusWarning, MAX_ACTIVE_PROJECTS } from '../../goals/focus';
import { projectSchema } from './schemas';

const command = defineCommand({
  name: 'get_focus_status',
  description: `Projects grouped by focus status (active / queued / frozen) with a warning when more than ${MAX_ACTIVE_PROJECTS} are active.`,
  input: z.object({}),
  output: z.object({
    active: z.array(projectSchema),
    queued: z.array(projectSchema),
    frozen: z.array(projectSchema),
    activeCount: z.number().int(),
    maxActive: z.number().int(),
    warning: z.string().nullable(),
  }),
  mutates: false,
  exposeToAi: true,
  run(ctx) {
    const rows = ctx.db
      .select()
      .from(projects)
      .where(and(isNull(projects.deletedAt), eq(projects.archived, false)))
      .orderBy(projects.createdAt, projects.id)
      .all();
    const active = rows.filter((p) => p.status === 'active');
    return {
      active,
      queued: rows.filter((p) => p.status === 'queued'),
      frozen: rows.filter((p) => p.status === 'frozen'),
      activeCount: active.length,
      maxActive: MAX_ACTIVE_PROJECTS,
      warning: focusWarning(active.length),
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_focus_status: typeof command;
  }
}
