import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { dayTemplates } from '../../db/schema';
import { dayTemplateSchema } from './schemas';

const command = defineCommand({
  name: 'list_day_templates',
  description: 'List the active day templates (weekday 0 = Sunday … 6 = Saturday) with their blocks.',
  input: z.object({}),
  output: z.array(dayTemplateSchema),
  mutates: false,
  exposeToAi: true,
  run(ctx) {
    return ctx.db
      .select()
      .from(dayTemplates)
      .where(and(isNull(dayTemplates.deletedAt), eq(dayTemplates.active, true)))
      .orderBy(asc(dayTemplates.weekday), asc(dayTemplates.id))
      .all();
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_day_templates: typeof command;
  }
}
