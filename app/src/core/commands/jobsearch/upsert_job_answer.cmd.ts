import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobAnswers } from '../../db/tables/jobsearch';
import { questionKey } from '../../jobsearch/normalize';
import { scrubOtp } from '../../jobsearch/scrub';
import { answerRow, JOBS_MCP_GROUP, text } from './schemas';

const command = defineCommand({
  name: 'upsert_job_answer',
  description:
    'Save an answer-bank entry for a recurring application question (notice period, availability, work authorization, location, relocation, compensation expectations, portfolio links…) with its source; the same question replaces the old answer. confirmed=true stamps last-confirmed.',
  input: z.object({
    id: z.string().optional(),
    question: text(1000).min(1, 'Question is required'),
    answer: text(10000).min(1, 'Answer is required'),
    category: text(60).default('other'),
    source: text(300).min(1, 'Source is required'),
    confirmed: z.boolean().default(false),
  }),
  output: answerRow,
  mutates: true,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const key = questionKey(input.question);
    const existing = input.id
      ? ctx.getOrThrow(jobAnswers, input.id)
      : ctx.db
          .select()
          .from(jobAnswers)
          .where(and(isNull(jobAnswers.deletedAt), eq(jobAnswers.questionKey, key)))
          .get();
    const values = {
      question: input.question,
      questionKey: key,
      answer: scrubOtp(input.answer),
      category: input.category,
      source: input.source,
      ...(input.confirmed ? { lastConfirmedAt: ctx.nowIso } : {}),
    };
    if (existing) return ctx.update(jobAnswers, existing.id, values);
    return ctx.insert(jobAnswers, { ...values, lastConfirmedAt: input.confirmed ? ctx.nowIso : null });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    upsert_job_answer: typeof command;
  }
}
