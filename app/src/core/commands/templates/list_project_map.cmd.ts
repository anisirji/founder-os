import { asc, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { projectMap } from '../../db/schema';
import { projectMapSchema } from './schemas';

const command = defineCommand({
  name: 'list_project_map',
  description: 'List the weekly project map: the focus project (or label) for each weekday (0 = Sunday).',
  input: z.object({}),
  output: z.array(projectMapSchema),
  mutates: false,
  exposeToAi: true,
  run(ctx) {
    return ctx.db
      .select()
      .from(projectMap)
      .where(isNull(projectMap.deletedAt))
      .orderBy(asc(projectMap.weekday), asc(projectMap.id))
      .all();
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_project_map: typeof command;
  }
}
