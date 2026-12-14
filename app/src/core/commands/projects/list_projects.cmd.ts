import { asc, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { projects } from '../../db/schema';
import { projectSchema } from './schemas';

const command = defineCommand({
  name: 'list_projects',
  description: 'List projects (archived ones only when asked).',
  input: z.object({ includeArchived: z.boolean().default(false) }),
  output: z.array(projectSchema),
  mutates: false,
  exposeToAi: true,
  run(ctx, input) {
    const rows = ctx.db
      .select()
      .from(projects)
      .where(isNull(projects.deletedAt))
      .orderBy(asc(projects.id))
      .all();
    return input.includeArchived ? rows : rows.filter((p) => !p.archived);
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_projects: typeof command;
  }
}
