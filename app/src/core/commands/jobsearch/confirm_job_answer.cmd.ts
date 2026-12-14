import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobAnswers } from '../../db/tables/jobsearch';
import { answerRow, JOBS_MCP_GROUP } from './schemas';

const command = defineCommand({
  name: 'confirm_job_answer',
  description: 'Mark an answer-bank entry as confirmed by the owner today (updates last confirmed).',
  input: z.object({ id: z.string().min(1) }),
  output: answerRow,
  mutates: true,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    ctx.getOrThrow(jobAnswers, input.id);
    return ctx.update(jobAnswers, input.id, { lastConfirmedAt: ctx.nowIso });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    confirm_job_answer: typeof command;
  }
}
