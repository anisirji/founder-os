import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { projectMap, projects } from '../../db/schema';
import { mapEntry, weekdayInput } from '../../plan/templates';
import { projectMapSchema } from './schemas';

/** Set the focus project (or a label such as "Pending deliverables") of one or more weekdays. */
const command = defineCommand({
  name: 'set_project_map',
  description:
    'Set the focus project of the day for weekdays (fills the "focus project" slot of day templates). projectId null + label for days like "Pending deliverables"; neither clears the day.',
  input: z.object({
    weekdays: z.array(weekdayInput).min(1).max(7),
    projectId: z.string().nullable().default(null),
    label: z.string().trim().max(80).nullable().optional(),
  }),
  output: z.array(projectMapSchema),
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    if (input.projectId) ctx.getOrThrow(projects, input.projectId);
    const label = input.label?.trim() || null;
    const out = [];
    for (const weekday of [...new Set(input.weekdays)]) {
      const existing = mapEntry(ctx.db, weekday);
      if (!input.projectId && !label) {
        // Neither project nor label: clear that weekday.
        if (existing) ctx.softDelete(projectMap, existing.id);
        continue;
      }
      out.push(
        existing
          ? ctx.update(projectMap, existing.id, { projectId: input.projectId, label })
          : ctx.insert(projectMap, { weekday, projectId: input.projectId, label }),
      );
    }
    return out;
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    set_project_map: typeof command;
  }
}
