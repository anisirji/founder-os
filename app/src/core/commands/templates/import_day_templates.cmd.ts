import { and, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { dayTemplates, projectMap, projects, type DayTemplateBlock } from '../../db/schema';
import {
  activeTemplate,
  checkTemplateBlocks,
  mapEntry,
  sortTemplateBlocks,
  weekdayInput,
  WEEKDAY_NAMES,
} from '../../plan/templates';
import { CommandError } from '../../bus/types';

/**
 * Load day templates + the weekly project map in the shape of `worktree/seed/templates.json` (camelCase
 * keys). Projects may be given by name; unknown names are created as business projects (DECISIONS §23).
 * With `replace` (default) the weekdays in the file replace the existing ones; one undo reverts all.
 */
const command = defineCommand({
  name: 'import_day_templates',
  description:
    'Load day templates and the weekly project map (templates.json shape; projects by name or id).',
  input: z.object({
    dayTemplates: z
      .array(
        z.object({
          weekday: weekdayInput,
          name: z.string().trim().min(1).max(80),
          blocks: z.array(
            z.object({
              start: z.string(),
              end: z.string(),
              title: z.string().trim().min(1).max(200),
              project: z.string().nullable().optional(),
              projectId: z.string().nullable().optional(),
              kind: z.enum(['fixed', 'flexible', 'break', 'meeting']).default('flexible'),
              focusProjectSlot: z.boolean().default(false),
            }),
          ),
        }),
      )
      .default([]),
    projectMap: z
      .array(
        z.object({
          weekday: weekdayInput,
          project: z.string().nullable().optional(),
          projectId: z.string().nullable().optional(),
          label: z.string().nullable().optional(),
        }),
      )
      .default([]),
    replace: z.boolean().default(true),
  }),
  output: z.object({
    templates: z.number().int(),
    mapEntries: z.number().int(),
    createdProjects: z.array(z.string()),
    skippedWeekdays: z.array(z.string()),
  }),
  mutates: true,
  exposeToAi: false,
  run(ctx, input) {
    const createdProjects: string[] = [];
    const resolve = (name?: string | null, id?: string | null): string | null => {
      if (id) return ctx.getOrThrow(projects, id).id;
      if (!name?.trim()) return null;
      const found = ctx.db
        .select({ id: projects.id })
        .from(projects)
        .where(and(isNull(projects.deletedAt), sql`lower(${projects.name}) = lower(${name.trim()})`))
        .get();
      if (found) return found.id;
      const created = ctx.run('create_project', { name: name.trim(), area: 'business', color: '#8A8F98' });
      createdProjects.push(created.name);
      return created.id;
    };

    let templates = 0;
    const skippedWeekdays: string[] = [];
    for (const t of input.dayTemplates) {
      const blocks: DayTemplateBlock[] = sortTemplateBlocks(
        t.blocks.map((b) => ({
          start: b.start,
          end: b.end,
          title: b.title,
          projectId: b.focusProjectSlot ? null : resolve(b.project, b.projectId),
          kind: b.kind,
          focusProjectSlot: b.focusProjectSlot,
        })),
      );
      const problem = checkTemplateBlocks(blocks);
      if (problem) throw new CommandError('validation_error', `${WEEKDAY_NAMES[t.weekday]}: ${problem}`);
      const existing = activeTemplate(ctx.db, t.weekday);
      if (existing && !input.replace) {
        skippedWeekdays.push(WEEKDAY_NAMES[t.weekday]!);
        continue;
      }
      if (existing) ctx.update(dayTemplates, existing.id, { name: t.name, blocks });
      else ctx.insert(dayTemplates, { weekday: t.weekday, name: t.name, blocks, active: true });
      templates++;
    }

    let mapEntries = 0;
    for (const m of input.projectMap) {
      const projectId = resolve(m.project, m.projectId);
      const label = m.label?.trim() || null;
      const existing = mapEntry(ctx.db, m.weekday);
      if (existing && !input.replace) continue;
      if (!projectId && !label) {
        if (existing) ctx.softDelete(projectMap, existing.id);
        continue;
      }
      if (existing) ctx.update(projectMap, existing.id, { projectId, label });
      else ctx.insert(projectMap, { weekday: m.weekday, projectId, label });
      mapEntries++;
    }
    return { templates, mapEntries, createdProjects, skippedWeekdays };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    import_day_templates: typeof command;
  }
}
