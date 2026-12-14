import { and, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { projects, PROJECT_AREAS } from '../../db/schema';
import { hexColor, projectSchema } from './schemas';

const command = defineCommand({
  name: 'update_project',
  description: 'Rename a project or change its area, colour or archived flag.',
  input: z.object({
    id: z.string(),
    name: z.string().trim().min(1, 'Name is required').max(80).optional(),
    area: z.enum(PROJECT_AREAS).optional(),
    color: hexColor.optional(),
    archived: z.boolean().optional(),
  }),
  output: projectSchema,
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const project = ctx.getOrThrow(projects, input.id);
    if (input.name !== undefined) {
      const clash = ctx.db
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            isNull(projects.deletedAt),
            ne(projects.id, project.id),
            sql`lower(${projects.name}) = lower(${input.name})`,
          ),
        )
        .get();
      if (clash) throw new CommandError('conflict', `A project named "${input.name}" already exists`, 'name');
    }
    const { id: _id, ...patch } = input;
    return ctx.update(projects, project.id, patch);
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    update_project: typeof command;
  }
}
