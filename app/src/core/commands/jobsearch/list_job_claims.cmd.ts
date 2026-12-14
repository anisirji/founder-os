import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobClaims } from '../../db/tables/jobsearch';
import { claimRow, JOBS_MCP_GROUP } from './schemas';

const command = defineCommand({
  name: 'list_job_claims',
  description:
    'List task claims: live ones (default), or all recent ones; optionally for one agent or resource.',
  input: z.object({
    activeOnly: z.boolean().default(true),
    agentId: z.string().optional(),
    resource: z.string().optional(),
    limit: z.number().int().min(1).max(500).default(100),
  }),
  output: z.array(claimRow.and(z.object({ active: z.boolean() }))),
  mutates: false,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    return ctx.db
      .select()
      .from(jobClaims)
      .where(
        and(
          isNull(jobClaims.deletedAt),
          input.activeOnly ? isNull(jobClaims.releasedAt) : undefined,
          input.activeOnly ? gt(jobClaims.expiresAt, ctx.nowIso) : undefined,
          input.agentId ? eq(jobClaims.agentId, input.agentId) : undefined,
          input.resource ? eq(jobClaims.resource, input.resource) : undefined,
        ),
      )
      .orderBy(desc(jobClaims.claimedAt))
      .limit(input.limit)
      .all()
      .map((c) => ({ ...c, active: !c.releasedAt && c.expiresAt > ctx.nowIso }));
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_job_claims: typeof command;
  }
}
