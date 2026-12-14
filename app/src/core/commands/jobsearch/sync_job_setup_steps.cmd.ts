import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobSetupSteps } from '../../db/tables/jobsearch';
import { bundledSetupSteps, seedStepSchema } from '../../jobsearch/setupSeed';

/** Seeds the bundled setup guide into job_setup_steps by key (internal; runs at startup as actor system). */
const command = defineCommand({
  name: 'sync_job_setup_steps',
  description: 'Seed the bundled job-search setup guide into the setup checklist (internal).',
  input: z.object({ steps: z.array(seedStepSchema).max(200).optional() }),
  output: z.object({ added: z.number().int(), updated: z.number().int() }),
  mutates: true,
  exposeToAi: false,
  run(ctx, input) {
    let added = 0;
    let updated = 0;
    for (const s of input.steps ?? bundledSetupSteps()) {
      const row = ctx.db
        .select()
        .from(jobSetupSteps)
        .where(and(isNull(jobSetupSteps.deletedAt), eq(jobSetupSteps.key, s.key)))
        .get();
      const content = {
        title: s.title,
        body: s.body,
        category: s.category ?? null,
        sortOrder: s.sortOrder,
        copy: s.copy,
        lang: s.lang ?? null,
      };
      if (!row) {
        ctx.insert(jobSetupSteps, { key: s.key, ...content, source: 'seed' });
        added++;
      } else if (row.source === 'seed') {
        // ctx.update writes (and logs) nothing for an unchanged row; only count real refreshes
        const changed = (Object.keys(content) as (keyof typeof content)[]).some((k) => content[k] !== row[k]);
        if (changed) {
          ctx.update(jobSetupSteps, row.id, content);
          updated++;
        }
      }
    }
    return { added, updated };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    sync_job_setup_steps: typeof command;
  }
}
