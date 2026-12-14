import { asc, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobConnections } from '../../db/tables/jobsearch';
import { connectionRow, JOBS_MCP_GROUP } from './schemas';

const command = defineCommand({
  name: 'list_job_connections',
  description:
    'List account connections (platform, account, environment, status, last check, next login step, credential reference).',
  input: z.object({}),
  output: z.array(connectionRow),
  mutates: false,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx) {
    return ctx.db
      .select()
      .from(jobConnections)
      .where(isNull(jobConnections.deletedAt))
      .orderBy(asc(jobConnections.platform))
      .all();
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_job_connections: typeof command;
  }
}
