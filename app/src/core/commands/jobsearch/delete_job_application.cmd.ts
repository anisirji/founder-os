import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobApplications } from '../../db/schema';
import { syncFollowUp, unfeedRow } from '../../trackers/feed';
import { applicationRow, JOBS_MCP_GROUP } from './schemas';

const command = defineCommand({
  name: 'delete_job_application',
  description:
    'Delete an application record; the goal progress it logged and its open follow-up task are removed too (the opportunity stays saved).',
  input: z.object({ id: z.string() }),
  output: applicationRow,
  mutates: true,
  exposeToAi: true,
  confirm: 'ai_only',
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const row = ctx.getOrThrow(jobApplications, input.id);
    unfeedRow(ctx, row.id);
    syncFollowUp(ctx, {
      currentTaskId: row.followUpTaskId,
      followUpAt: null,
      closed: true,
      title: '',
      projectId: null,
    });
    return ctx.softDelete(jobApplications, row.id);
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    delete_job_application: typeof command;
  }
}
