import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobAnswers } from '../../db/tables/jobsearch';
import { answerRow, JOBS_MCP_GROUP } from './schemas';

const command = defineCommand({
  name: 'delete_job_answer',
  description: 'Delete an answer-bank entry (answers already submitted stay frozen in their submission).',
  input: z.object({ id: z.string().min(1) }),
  output: answerRow,
  mutates: true,
  exposeToAi: true,
  confirm: 'ai_only',
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    return ctx.softDelete(jobAnswers, input.id);
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    delete_job_answer: typeof command;
  }
}
