import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobClaims } from '../../db/tables/jobsearch';
import { agentId, claimRow, JOBS_MCP_GROUP } from './schemas';

const command = defineCommand({
  name: 'renew_job_claim',
  description: 'Extend the lease of your live claim (fails if it expired or belongs to another agent).',
  input: z.object({
    claimId: z.string().min(1),
    agentId,
    leaseSeconds: z
      .number()
      .int()
      .min(30)
      .max(4 * 3600)
      .default(900),
  }),
  output: claimRow,
  mutates: true,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const c = ctx.getOrThrow(jobClaims, input.claimId);
    if (c.agentId !== input.agentId) throw new CommandError('conflict', `Claim belongs to ${c.agentId}`);
    if (c.releasedAt) throw new CommandError('conflict', `Claim was ${c.releaseReason ?? 'released'}`);
    if (c.expiresAt <= ctx.nowIso)
      throw new CommandError('conflict', 'Claim expired; check the latest state, then claim again');
    return ctx.update(jobClaims, c.id, {
      expiresAt: new Date(ctx.now.getTime() + input.leaseSeconds * 1000).toISOString(),
    });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    renew_job_claim: typeof command;
  }
}
