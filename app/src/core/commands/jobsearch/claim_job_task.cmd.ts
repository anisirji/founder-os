import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobClaims } from '../../db/tables/jobsearch';
import { openClaimRow } from '../../jobsearch/records';
import { agentId, claimRow, JOBS_MCP_GROUP, text } from './schemas';

const LEASE = z
  .number()
  .int()
  .min(30)
  .max(4 * 3600)
  .default(900);

const command = defineCommand({
  name: 'claim_job_task',
  description:
    'Claim a task so only ONE agent executes it (e.g. resource "submission:<applicationId>" or "message:<conversationId>"), with a lease that expires. Re-claiming your own claim renews it; a live claim by another agent is a conflict. Release it when done.',
  input: z.object({
    resource: text(200)
      .min(3)
      .regex(/^[a-z_]+:\S+$/, 'Use "<kind>:<id>", e.g. submission:01J…'),
    agentId,
    purpose: text(300).nullish(),
    leaseSeconds: LEASE,
  }),
  output: z.object({ claim: claimRow, renewed: z.boolean() }),
  mutates: true,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const expiresAt = new Date(ctx.now.getTime() + input.leaseSeconds * 1000).toISOString();
    const open = openClaimRow(ctx.db, input.resource);
    if (open) {
      const live = open.expiresAt > ctx.nowIso;
      if (live && open.agentId !== input.agentId)
        throw new CommandError(
          'conflict',
          `${input.resource} is claimed by ${open.agentId} until ${open.expiresAt}${open.purpose ? ` (${open.purpose})` : ''}`,
        );
      if (live) {
        const claim = ctx.update(jobClaims, open.id, { expiresAt, purpose: input.purpose ?? open.purpose });
        return { claim, renewed: true };
      }
      ctx.update(jobClaims, open.id, { releasedAt: open.expiresAt, releaseReason: 'expired' });
    }
    const claim = ctx.insert(jobClaims, {
      resource: input.resource,
      agentId: input.agentId,
      purpose: input.purpose ?? null,
      claimedAt: ctx.nowIso,
      expiresAt,
    });
    return { claim, renewed: false };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    claim_job_task: typeof command;
  }
}
