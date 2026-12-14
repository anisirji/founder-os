import { and, count, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { newId } from '../../db/ids';
import { dayTemplates, projectMap, tasks } from '../../db/schema';
import { getConnectRuntime } from '../../importexport/runtimePort';
import { currentSeed } from '../../importexport/seedContext';
import previewImport from './preview_import.cmd';
import { previewResult } from './schemas';

/**
 * First-run seed (DECISIONS §21): `confirm: false` previews the plan file, templates, project map, parked
 * list and project statuses. `confirm: true` applies everything as actor `import` in ONE undo batch.
 * The seed is your own `<userData>/seed/` folder when it has a plan file, else the bundled example (see seed.ts).
 */
const command = defineCommand({
  name: 'seed_import',
  description:
    'Preview or apply the starting plan (goals, tasks, week blocks, templates, parking lot): your own seed folder, or the example.',
  input: z.object({ confirm: z.boolean().default(false) }),
  output: z.object({
    applied: z.boolean(),
    /** `owner`: <userData>/seed/; `example`: the bundled example plan */
    source: z.enum(['owner', 'example']),
    plan: previewResult,
    templates: z.object({ days: z.number(), existing: z.number(), career_share: z.number() }),
    project_map: z.object({ days: z.number(), existing: z.number() }),
    parked: z.object({ items: z.array(z.string()), existing: z.number() }),
    statuses: z.array(z.object({ project: z.string(), status: z.string() })),
    batch_id: z.string().nullable(),
  }),
  mutates: false,
  exposeToAi: false,
  async run(ctx, input) {
    const seed = currentSeed(ctx);
    const text = seed.planText;
    const fileName = seed.planFileName;
    const plan = await previewImport.run(ctx, { text, fileName });
    const liveTemplates =
      ctx.db
        .select({ n: count() })
        .from(dayTemplates)
        .where(and(isNull(dayTemplates.deletedAt), eq(dayTemplates.active, true)))
        .get()?.n ?? 0;
    const liveMap =
      ctx.db.select({ n: count() }).from(projectMap).where(isNull(projectMap.deletedAt)).get()?.n ?? 0;
    const existingParked = seed.parked.items.filter(
      (i) =>
        !!ctx.db
          .select({ id: tasks.id })
          .from(tasks)
          .where(and(isNull(tasks.deletedAt), sql`lower(${tasks.title}) = lower(${i.title})`))
          .get(),
    ).length;
    const summary = {
      source: seed.source,
      plan,
      templates: {
        days: seed.templates.day_templates.length,
        existing: liveTemplates,
        career_share: seed.templates.career_share.share,
      },
      project_map: { days: seed.templates.project_map.length, existing: liveMap },
      parked: { items: seed.parked.items.map((i) => i.title), existing: existingParked },
      statuses: seed.parked.statuses,
    };
    if (!input.confirm) return { ...summary, applied: false, batch_id: null };
    if (plan.status === 'invalid')
      throw new CommandError('validation_error', 'The seed plan file is invalid');

    const { bus } = getConnectRuntime();
    const batchId = newId(ctx.now.getTime());
    if (plan.status === 'ready') {
      const res = await bus.runRaw('apply_import', { text, fileName }, { actor: 'import', batchId });
      if (!res.ok) throw new CommandError(res.error.code, res.error.message, res.error.field);
    }
    const extras = await bus.runRaw('apply_seed_extras', {}, { actor: 'import', batchId });
    if (!extras.ok) throw new CommandError(extras.error.code, extras.error.message, extras.error.field);
    return { ...summary, applied: true, batch_id: batchId };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    seed_import: typeof command;
  }
}
