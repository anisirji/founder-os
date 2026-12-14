import { and, desc, eq, isNull, like, or } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobOpportunities, OPPORTUNITY_STATUSES } from '../../db/tables/jobsearch';
import { JOBS_MCP_GROUP, opportunityRow } from './schemas';

const command = defineCommand({
  name: 'list_job_opportunities',
  description:
    'List saved opportunities (newest first), optionally by status, location eligibility or text search.',
  input: z.object({
    status: z.enum([...OPPORTUNITY_STATUSES, 'all']).default('all'),
    locationEligibility: z.enum(['eligible', 'ineligible', 'unknown']).optional(),
    search: z.string().trim().max(200).optional(),
    limit: z.number().int().min(1).max(500).default(100),
  }),
  output: z.array(opportunityRow),
  mutates: false,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const q = input.search ? `%${input.search.replace(/[%_]/g, '')}%` : null;
    return ctx.db
      .select()
      .from(jobOpportunities)
      .where(
        and(
          isNull(jobOpportunities.deletedAt),
          input.status === 'all' ? undefined : eq(jobOpportunities.status, input.status),
          input.locationEligibility
            ? eq(jobOpportunities.locationEligibility, input.locationEligibility)
            : undefined,
          q ? or(like(jobOpportunities.company, q), like(jobOpportunities.role, q)) : undefined,
        ),
      )
      .orderBy(desc(jobOpportunities.createdAt))
      .limit(input.limit)
      .all();
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_job_opportunities: typeof command;
  }
}
