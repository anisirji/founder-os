import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobConnections } from '../../db/tables/jobsearch';
import { connectionRow, JOBS_MCP_GROUP } from './schemas';

const command = defineCommand({
  name: 'delete_job_connection',
  description:
    'Remove an account connection record (the protected credential itself is managed in Settings).',
  input: z.object({ id: z.string().min(1) }),
  output: connectionRow,
  mutates: true,
  exposeToAi: false,
  confirm: 'ai_only',
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    return ctx.softDelete(jobConnections, input.id);
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    delete_job_connection: typeof command;
  }
}
