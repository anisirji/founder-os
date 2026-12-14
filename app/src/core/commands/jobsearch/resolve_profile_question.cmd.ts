import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobProfileQuestions } from '../../db/tables/jobsearch';
import { JOBS_MCP_GROUP, questionRow, text } from './schemas';

const command = defineCommand({
  name: 'resolve_profile_question',
  description:
    'Answer (or dismiss) a missing-information question. By default the answer is also saved to the answer bank so it is reused; add profile facts with set_profile_fact.',
  input: z.object({
    id: z.string().min(1),
    status: z.enum(['answered', 'dismissed']).default('answered'),
    answer: text(10000).nullish(),
    saveToAnswerBank: z.boolean().default(true),
    category: text(60).nullish(),
    source: text(300).nullish(),
  }),
  output: z.object({ question: questionRow, answerId: z.string().nullable() }),
  mutates: true,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const q = ctx.getOrThrow(jobProfileQuestions, input.id);
    if (q.status !== 'open') throw new CommandError('conflict', `Question already ${q.status}`);
    if (input.status === 'answered' && !input.answer)
      throw new CommandError('validation_error', 'answer: Required to answer', 'answer');
    let answerId: string | null = null;
    if (input.status === 'answered' && input.saveToAnswerBank) {
      const a = ctx.run('upsert_job_answer', {
        question: q.question,
        answer: input.answer!,
        category: input.category ?? 'other',
        source: input.source ?? `owner answer (${ctx.actor})`,
        confirmed: true,
      });
      answerId = a.id;
    }
    const row = ctx.update(jobProfileQuestions, q.id, {
      status: input.status,
      answer: input.answer ?? null,
      answeredAt: ctx.nowIso,
      answerId,
    });
    return { question: row, answerId };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    resolve_profile_question: typeof command;
  }
}
