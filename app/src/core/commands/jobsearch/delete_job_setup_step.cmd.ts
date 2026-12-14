import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobSetupSteps } from '../../db/tables/jobsearch';
import { JOBS_MCP_GROUP, setupStepRow } from './schemas';

const command = defineCommand({
  name: 'delete_job_setup_step',
  description: 'Remove a setup step by key.',
  input: z.object({ key: z.string().min(1) }),
  output: setupStepRow,
  mutates: true,
  exposeToAi: false,
  confirm: 'ai_only',
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const s = ctx.db
      .select()
      .from(jobSetupSteps)
      .where(and(isNull(jobSetupSteps.deletedAt), eq(jobSetupSteps.key, input.key)))
      .get();
    if (!s) throw new CommandError('not_found', `No setup step ${input.key}`, 'key');
    return ctx.softDelete(jobSetupSteps, s.id);
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    delete_job_setup_step: typeof command;
  }
}
