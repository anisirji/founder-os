import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobActivity } from '../../db/tables/jobsearch';
import { scrubOtp } from '../../jobsearch/scrub';
import { activityRow, JOBS_MCP_GROUP, text } from './schemas';

const command = defineCommand({
  name: 'resolve_job_activity',
  description:
    'Mark a handoff, blocker or uncertain activity as resumed/resolved (it leaves the interrupted list).',
  input: z.object({ id: z.string().min(1), resolution: text(1000).nullish() }),
  output: activityRow,
  mutates: true,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const a = ctx.getOrThrow(jobActivity, input.id);
    if (a.resolvedAt) throw new CommandError('conflict', 'Already resolved');
    return ctx.update(jobActivity, a.id, {
      resolvedAt: ctx.nowIso,
      resolution: scrubOtp(input.resolution ?? 'Resolved'),
    });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    resolve_job_activity: typeof command;
  }
}
