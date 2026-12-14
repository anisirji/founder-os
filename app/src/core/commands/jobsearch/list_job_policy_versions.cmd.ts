import { desc, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobPolicyVersions } from '../../db/tables/jobsearch';
import { JOBS_MCP_GROUP } from './schemas';

const command = defineCommand({
  name: 'list_job_policy_versions',
  description: 'History of job-search policy changes (version, what changed, who, when, approval).',
  input: z.object({ limit: z.number().int().min(1).max(200).default(50) }),
  output: z.array(
    z.object({
      version: z.number().int(),
      changeSummary: z.string(),
      actor: z.string(),
      approvalId: z.string().nullable(),
      createdAt: z.string(),
    }),
  ),
  mutates: false,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    return ctx.db
      .select({
        version: jobPolicyVersions.version,
        changeSummary: jobPolicyVersions.changeSummary,
        actor: jobPolicyVersions.actor,
        approvalId: jobPolicyVersions.approvalId,
        createdAt: jobPolicyVersions.createdAt,
      })
      .from(jobPolicyVersions)
      .where(isNull(jobPolicyVersions.deletedAt))
      .orderBy(desc(jobPolicyVersions.version))
      .limit(input.limit)
      .all();
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_job_policy_versions: typeof command;
  }
}
