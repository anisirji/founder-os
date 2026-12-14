import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobApplications } from '../../db/schema';
import { jobOpportunities } from '../../db/tables/jobsearch';
import { JOBS_MCP_GROUP, opportunityRow } from './schemas';

const command = defineCommand({
  name: 'delete_job_opportunity',
  description: 'Delete a saved opportunity that has no application (delete the application first).',
  input: z.object({ id: z.string().min(1) }),
  output: opportunityRow,
  mutates: true,
  exposeToAi: true,
  confirm: 'ai_only',
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    ctx.getOrThrow(jobOpportunities, input.id);
    const app = ctx.db
      .select({ id: jobApplications.id })
      .from(jobApplications)
      .where(and(eq(jobApplications.opportunityId, input.id), isNull(jobApplications.deletedAt)))
      .get();
    if (app) throw new CommandError('conflict', `Opportunity has application ${app.id}; delete that first`);
    return ctx.softDelete(jobOpportunities, input.id);
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    delete_job_opportunity: typeof command;
  }
}
