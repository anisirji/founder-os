import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobSetupSteps } from '../../db/tables/jobsearch';
import { JOBS_MCP_GROUP, setupStepRow, text } from './schemas';

const command = defineCommand({
  name: 'set_job_setup_step',
  description:
    'Create or edit a setup step by key (title, Markdown body, category, order) or tick it done / not done.',
  input: z.object({
    key: text(80)
      .min(1)
      .regex(/^[a-z0-9][a-z0-9._-]*$/, 'Use a lowercase key like codex.agents_md'),
    title: text(200).min(1).optional(),
    body: z.string().max(50_000).optional(),
    category: text(60).nullish(),
    sortOrder: z.number().int().min(0).max(100_000).optional(),
    done: z.boolean().optional(),
    /** the body is a snippet to copy */
    copy: z.boolean().optional(),
    lang: text(40).nullish(),
  }),
  output: setupStepRow,
  mutates: true,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const existing = ctx.db
      .select()
      .from(jobSetupSteps)
      .where(and(isNull(jobSetupSteps.deletedAt), eq(jobSetupSteps.key, input.key)))
      .get();
    const done =
      input.done === undefined ? {} : { doneAt: input.done ? (existing?.doneAt ?? ctx.nowIso) : null };
    if (existing)
      return ctx.update(jobSetupSteps, existing.id, {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.body !== undefined ? { body: input.body } : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
        ...(input.copy !== undefined ? { copy: input.copy } : {}),
        ...(input.lang !== undefined ? { lang: input.lang } : {}),
        // an owner/agent content edit stops the bundled guide from overwriting it
        ...(input.title !== undefined || input.body !== undefined ? { source: 'user' as const } : {}),
        ...done,
      });
    if (!input.title) throw new CommandError('validation_error', 'title: Required for a new step', 'title');
    return ctx.insert(jobSetupSteps, {
      key: input.key,
      title: input.title,
      body: input.body ?? '',
      category: input.category ?? null,
      sortOrder: input.sortOrder ?? 0,
      doneAt: input.done ? ctx.nowIso : null,
      copy: input.copy ?? false,
      lang: input.lang ?? null,
      source: 'user',
    });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    set_job_setup_step: typeof command;
  }
}
