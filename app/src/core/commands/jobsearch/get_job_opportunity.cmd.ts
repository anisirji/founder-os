import { and, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobApplications } from '../../db/schema';
import { jobDescriptionSnapshots, jobOpportunities } from '../../db/tables/jobsearch';
import { applicationRow, JOBS_MCP_GROUP, opportunityRow } from './schemas';

const command = defineCommand({
  name: 'get_job_opportunity',
  description: 'Read one opportunity with its application (if any) and its job-description snapshot list.',
  input: z.object({ id: z.string().min(1) }),
  output: z.object({
    opportunity: opportunityRow,
    application: applicationRow.nullable(),
    snapshots: z.array(
      z.object({
        id: z.string(),
        capturedAt: z.string(),
        sourceUrl: z.string().nullable(),
        length: z.number(),
      }),
    ),
  }),
  mutates: false,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const opportunity = ctx.getOrThrow(jobOpportunities, input.id);
    const application =
      ctx.db
        .select()
        .from(jobApplications)
        .where(and(eq(jobApplications.opportunityId, input.id), isNull(jobApplications.deletedAt)))
        .get() ?? null;
    const snapshots = ctx.db
      .select()
      .from(jobDescriptionSnapshots)
      .where(
        and(eq(jobDescriptionSnapshots.opportunityId, input.id), isNull(jobDescriptionSnapshots.deletedAt)),
      )
      .orderBy(desc(jobDescriptionSnapshots.capturedAt))
      .all()
      .map((s) => ({ id: s.id, capturedAt: s.capturedAt, sourceUrl: s.sourceUrl, length: s.content.length }));
    return { opportunity, application, snapshots };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_job_opportunity: typeof command;
  }
}
