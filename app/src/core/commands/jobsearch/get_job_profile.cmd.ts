import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobProfileQuestions } from '../../db/tables/jobsearch';
import { currentProfile } from '../../jobsearch/records';
import type { ProfileFacts } from '../../jobsearch/types';
import { JOBS_MCP_GROUP } from './schemas';

const command = defineCommand({
  name: 'get_job_profile',
  description:
    'Read the verified job-search profile (employment, dates, education, skills, projects, achievements with numbers, links, contact): the current version, or an older one by number. Résumés may only use these facts.',
  input: z.object({ version: z.number().int().min(0).optional() }),
  output: z.object({
    version: z.number().int(),
    facts: z.custom<ProfileFacts>(),
    changeSummary: z.string(),
    actor: z.string(),
    createdAt: z.string().nullable(),
    openQuestions: z.number().int(),
  }),
  mutates: false,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const p = currentProfile(ctx.db, input.version);
    if (!p) throw new CommandError('not_found', `Profile version ${input.version} not found`, 'version');
    const open = ctx.db
      .select({ n: sql<number>`count(*)` })
      .from(jobProfileQuestions)
      .where(and(isNull(jobProfileQuestions.deletedAt), eq(jobProfileQuestions.status, 'open')))
      .get();
    return { ...p, openQuestions: Number(open?.n ?? 0) };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_job_profile: typeof command;
  }
}
