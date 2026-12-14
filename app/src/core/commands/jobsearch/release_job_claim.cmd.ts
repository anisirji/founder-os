import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobClaims } from '../../db/tables/jobsearch';
import { scrubOtp } from '../../jobsearch/scrub';
import { agentId, claimRow, JOBS_MCP_GROUP, text } from './schemas';

const command = defineCommand({
  name: 'release_job_claim',
  description:
    'Release your claim (outcome completed or released). The owner (in the app) may release any claim, e.g. a stuck one.',
  input: z.object({
    claimId: z.string().min(1),
    agentId: agentId.nullish(),
    reason: z.enum(['released', 'completed']).default('released'),
    note: text(500).nullish(),
  }),
  output: claimRow,
  mutates: true,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const c = ctx.getOrThrow(jobClaims, input.claimId);
    if (c.releasedAt)
      throw new CommandError('conflict', `Claim was already ${c.releaseReason ?? 'released'}`);
    if (ctx.actor !== 'user' && c.agentId !== input.agentId)
      throw new CommandError('conflict', `Claim belongs to ${c.agentId}`);
    return ctx.update(jobClaims, c.id, {
      releasedAt: ctx.nowIso,
      releaseReason: input.reason,
      note: scrubOtp(input.note ?? null),
    });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    release_job_claim: typeof command;
  }
}
