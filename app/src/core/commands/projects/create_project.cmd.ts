import { and, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { projects, PROJECT_AREAS, PROJECT_STATUSES } from '../../db/schema';
import { hexColor, projectSchema } from './schemas';

const command = defineCommand({
  name: 'create_project',
  description:
    'Create a project (area career or business) with a display colour and focus status (active, queued or frozen).',
  input: z.object({
    name: z.string().trim().min(1, 'Name is required').max(80),
    area: z.enum(PROJECT_AREAS).default('business'),
    color: hexColor.default('#8A8F98'),
    status: z.enum(PROJECT_STATUSES).default('active'),
    archived: z.boolean().default(false),
  }),
  output: projectSchema,
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const clash = ctx.db
      .select({ id: projects.id })
      .from(projects)
      .where(and(isNull(projects.deletedAt), sql`lower(${projects.name}) = lower(${input.name})`))
      .get();
    if (clash) throw new CommandError('conflict', `A project named "${input.name}" already exists`, 'name');
    return ctx.insert(projects, {
      name: input.name,
      area: input.area,
      color: input.color,
      status: input.status,
      archived: input.archived,
    });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    create_project: typeof command;
  }
}
