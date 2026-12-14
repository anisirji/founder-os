import { and, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobProfileQuestions, PROFILE_QUESTION_STATUSES } from '../../db/tables/jobsearch';
import { JOBS_MCP_GROUP, questionRow } from './schemas';

const command = defineCommand({
  name: 'list_profile_questions',
  description:
    'List missing-information questions for the owner (open by default, or answered/dismissed/all).',
  input: z.object({
    status: z.enum([...PROFILE_QUESTION_STATUSES, 'all']).default('open'),
    applicationId: z.string().optional(),
  }),
  output: z.array(questionRow),
  mutates: false,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    return ctx.db
      .select()
      .from(jobProfileQuestions)
      .where(
        and(
          isNull(jobProfileQuestions.deletedAt),
          input.status === 'all' ? undefined : eq(jobProfileQuestions.status, input.status),
          input.applicationId ? eq(jobProfileQuestions.applicationId, input.applicationId) : undefined,
        ),
      )
      .orderBy(desc(jobProfileQuestions.createdAt))
      .all();
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_profile_questions: typeof command;
  }
}
