import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobNeedsYou } from '../../db/tables/jobsearch';
import { scrubOtp } from '../../jobsearch/scrub';
import { JOBS_MCP_GROUP, needsYouRow, text } from './schemas';

const command = defineCommand({
  name: 'resolve_job_needs_you',
  description:
    'Mark a Needs You item done (resolved) or not needed (dismissed), with a short note. Never include codes.',
  input: z.object({
    id: z.string().min(1),
    status: z.enum(['resolved', 'dismissed']).default('resolved'),
    resolution: text(1000).nullish(),
  }),
  output: needsYouRow,
  mutates: true,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const n = ctx.getOrThrow(jobNeedsYou, input.id);
    if (n.status !== 'open') throw new CommandError('conflict', `Already ${n.status}`);
    return ctx.update(jobNeedsYou, n.id, {
      status: input.status,
      resolvedAt: ctx.nowIso,
      resolution: scrubOtp(input.resolution ?? null),
    });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    resolve_job_needs_you: typeof command;
  }
}
