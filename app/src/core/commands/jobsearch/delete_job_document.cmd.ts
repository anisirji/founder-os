import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobDocuments } from '../../db/tables/jobsearch';
import { documentRow, JOBS_MCP_GROUP } from './schemas';

const command = defineCommand({
  name: 'delete_job_document',
  description: 'Delete a draft résumé / cover letter. Documents attached to a submission cannot be deleted.',
  input: z.object({ id: z.string().min(1) }),
  output: documentRow,
  mutates: true,
  exposeToAi: true,
  confirm: 'ai_only',
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const doc = ctx.getOrThrow(jobDocuments, input.id);
    if (doc.lockedAt)
      throw new CommandError('conflict', 'This document was attached to a submission and is kept as sent');
    return ctx.softDelete(jobDocuments, doc.id);
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    delete_job_document: typeof command;
  }
}
