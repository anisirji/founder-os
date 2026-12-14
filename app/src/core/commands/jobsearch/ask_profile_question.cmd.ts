import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobApplications } from '../../db/schema';
import { jobProfileQuestions } from '../../db/tables/jobsearch';
import { questionKey } from '../../jobsearch/normalize';
import { scrubOtp } from '../../jobsearch/scrub';
import { agentId, JOBS_MCP_GROUP, questionRow, text } from './schemas';

const command = defineCommand({
  name: 'ask_profile_question',
  description:
    'Put a missing-information question in Needs You (e.g. a date, number or answer the verified profile lacks). Asked once: an identical open question is reused.',
  input: z.object({
    question: text(1000).min(1, 'Question is required'),
    field: text(200).nullish(),
    context: text(2000).nullish(),
    applicationId: z.string().nullish(),
    agentId: agentId.nullish(),
  }),
  output: z.object({ question: questionRow, created: z.boolean() }),
  mutates: true,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    if (input.applicationId) ctx.getOrThrow(jobApplications, input.applicationId);
    const key = questionKey(input.question);
    const existing = ctx.db
      .select()
      .from(jobProfileQuestions)
      .where(
        and(
          isNull(jobProfileQuestions.deletedAt),
          eq(jobProfileQuestions.status, 'open'),
          eq(jobProfileQuestions.questionKey, key),
        ),
      )
      .get();
    if (existing) return { question: existing, created: false };
    const row = ctx.insert(jobProfileQuestions, {
      question: scrubOtp(input.question),
      questionKey: key,
      field: input.field ?? null,
      context: scrubOtp(input.context ?? null),
      applicationId: input.applicationId ?? null,
      status: 'open',
      askedBy: input.agentId ?? ctx.actor,
    });
    return { question: row, created: true };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    ask_profile_question: typeof command;
  }
}
