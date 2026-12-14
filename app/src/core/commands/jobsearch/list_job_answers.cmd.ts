import { and, asc, eq, isNull, like, or } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobAnswers } from '../../db/tables/jobsearch';
import { answerRow, JOBS_MCP_GROUP } from './schemas';

const command = defineCommand({
  name: 'list_job_answers',
  description: 'List the answer bank, optionally by category or text search on question/answer.',
  input: z.object({ category: z.string().optional(), search: z.string().trim().max(200).optional() }),
  output: z.array(answerRow),
  mutates: false,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const q = input.search ? `%${input.search.replace(/[%_]/g, '')}%` : null;
    return ctx.db
      .select()
      .from(jobAnswers)
      .where(
        and(
          isNull(jobAnswers.deletedAt),
          input.category ? eq(jobAnswers.category, input.category) : undefined,
          q ? or(like(jobAnswers.question, q), like(jobAnswers.answer, q)) : undefined,
        ),
      )
      .orderBy(asc(jobAnswers.category), asc(jobAnswers.question))
      .all();
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_job_answers: typeof command;
  }
}
