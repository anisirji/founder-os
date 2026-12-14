import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand, type Ctx } from '../../bus/types';
import type { CommandName } from '@shared/commands';
import { dayTemplates, projectMap, projects, tasks, type DayTemplateBlock } from '../../db/schema';
import { camelizeKeys } from '../../adapters/case';
import { WEEKDAYS } from '../../importexport/seed';
import { currentSeed } from '../../importexport/seedContext';

/** Run another domain's command by name; `null` when it does not exist (or rejects our guessed input shape). */
function tryRun(ctx: Ctx, name: string, input: unknown): unknown {
  try {
    return ctx.run(name as CommandName, input as never);
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === 'unknown_command' || code === 'validation_error') return null;
    throw e;
  }
}

const projectIdByName = (ctx: Ctx, name: string | null) =>
  name
    ? (ctx.db
        .select({ id: projects.id })
        .from(projects)
        .where(and(isNull(projects.deletedAt), sql`lower(${projects.name}) = lower(${name})`))
        .get()?.id ?? null)
    : null;

/**
 * The parts of the first-run seed that `.anios.json` v1.0 cannot carry: weekday templates + weekly project map
 * (DECISIONS §19), the parking lot as `parked` tasks and project statuses (DECISIONS §16). Idempotent: templates are
 * only seeded when none exist yet, and tasks whose title already exists are skipped. Prefers the plan domain's
 * `import_day_templates` and the goals domain's `create_task` / `set_project_status`, and falls back to
 * direct (recorded, undoable) writes when those are not available.
 */
const command = defineCommand({
  name: 'apply_seed_extras',
  description:
    'Apply the first-run seed templates, project map, parked tasks and project statuses (internal).',
  input: z.object({
    templates: z.boolean().default(true),
    parked: z.boolean().default(true),
    statuses: z.boolean().default(true),
  }),
  output: z.object({
    templates: z.number(),
    project_map: z.number(),
    parked: z.number(),
    statuses: z.number(),
    skipped: z.array(z.string()),
  }),
  mutates: true,
  exposeToAi: false,
  run(ctx, input) {
    const out = { templates: 0, project_map: 0, parked: 0, statuses: 0, skipped: [] as string[] };
    const seed = currentSeed(ctx);
    const SEED_TEMPLATES = seed.templates;
    const SEED_PARKED = seed.parked;
    if (input.templates) {
      const hasTemplates = !!ctx.db
        .select({ id: dayTemplates.id })
        .from(dayTemplates)
        .where(and(isNull(dayTemplates.deletedAt), eq(dayTemplates.active, true)))
        .get();
      const hasMap = !!ctx.db
        .select({ id: projectMap.id })
        .from(projectMap)
        .where(isNull(projectMap.deletedAt))
        .get();
      if (SEED_TEMPLATES.day_templates.length === 0 && SEED_TEMPLATES.project_map.length === 0) {
        out.skipped.push('templates: none in the seed');
      } else if (hasTemplates || hasMap) {
        out.skipped.push('templates: already set up');
      } else {
        // plan domain: import_day_templates takes templates.json camelized (projects by name)
        const viaPlan = tryRun(ctx, 'import_day_templates', {
          dayTemplates: camelizeKeys(SEED_TEMPLATES.day_templates),
          projectMap: camelizeKeys(SEED_TEMPLATES.project_map),
          replace: true,
        });
        if (!viaPlan) {
          for (const t of SEED_TEMPLATES.day_templates) {
            const blocks: DayTemplateBlock[] = t.blocks.map((b) => ({
              start: b.start,
              end: b.end,
              title: b.title,
              projectId: projectIdByName(ctx, b.project),
              kind: b.kind,
              focusProjectSlot: b.focus_project_slot,
            }));
            ctx.insert(dayTemplates, {
              weekday: WEEKDAYS.indexOf(t.weekday),
              name: t.name,
              blocks,
              active: true,
            });
          }
          for (const m of SEED_TEMPLATES.project_map)
            ctx.insert(projectMap, {
              weekday: WEEKDAYS.indexOf(m.weekday),
              projectId: projectIdByName(ctx, m.project),
              label: m.label ?? null,
            });
        }
        out.templates = SEED_TEMPLATES.day_templates.length;
        out.project_map = SEED_TEMPLATES.project_map.length;
      }
    }
    if (input.parked) {
      for (const item of SEED_PARKED.items) {
        const exists = ctx.db
          .select({ id: tasks.id })
          .from(tasks)
          .where(and(isNull(tasks.deletedAt), sql`lower(${tasks.title}) = lower(${item.title})`))
          .get();
        if (exists) {
          out.skipped.push(`parked:${item.title}`);
          continue;
        }
        const projectId = projectIdByName(ctx, item.project) ?? undefined;
        const created = ctx.run(
          'create_task' as CommandName,
          {
            title: item.title,
            ...(projectId ? { projectId } : {}),
            status: 'parked',
            priority: 4,
          } as never,
        );
        if (!created) throw new CommandError('internal', 'create_task returned nothing');
        out.parked++;
      }
    }
    if (input.statuses) {
      for (const s of SEED_PARKED.statuses) {
        const id = projectIdByName(ctx, s.project);
        if (!id) continue;
        const row = ctx.getOrThrow(projects, id);
        if (row.status === s.status) continue;
        if (!tryRun(ctx, 'set_project_status', { id, status: s.status }))
          ctx.update(projects, id, { status: s.status });
        out.statuses++;
      }
    }
    return out;
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    apply_seed_extras: typeof command;
  }
}
