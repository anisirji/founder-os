import { and, desc, eq, gte, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobActivity } from '../../db/tables/jobsearch';
import { interruptedActivityFilter } from '../../jobsearch/interrupted';
import { activityRow, isoDateTime, JOBS_MCP_GROUP } from './schemas';

const command = defineCommand({
  name: 'list_job_activity',
  description:
    'Activity timeline (newest first): for one application, since a time, by agent, or only unresolved handoffs / blockers / uncertain outcomes.',
  input: z.object({
    applicationId: z.string().optional(),
    since: isoDateTime.optional(),
    agentId: z.string().optional(),
    unresolvedOnly: z.boolean().default(false),
    limit: z.number().int().min(1).max(500).default(100),
  }),
  output: z.array(activityRow),
  mutates: false,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const t = jobActivity;
    return ctx.db
      .select()
      .from(t)
      .where(
        and(
          isNull(t.deletedAt),
          input.applicationId ? eq(t.applicationId, input.applicationId) : undefined,
          input.since ? gte(t.createdAt, input.since) : undefined,
          input.agentId ? eq(t.agentId, input.agentId) : undefined,
          input.unresolvedOnly ? interruptedActivityFilter() : undefined,
        ),
      )
      .orderBy(desc(t.createdAt))
      .limit(input.limit)
      .all();
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_job_activity: typeof command;
  }
}
