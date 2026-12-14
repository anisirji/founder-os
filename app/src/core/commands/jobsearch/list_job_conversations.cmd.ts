import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { AWAITING, CONVERSATION_STATUSES, jobConversations } from '../../db/tables/jobsearch';
import { conversationRow, JOBS_MCP_GROUP } from './schemas';

const command = defineCommand({
  name: 'list_job_conversations',
  description:
    'List recruiter / employer conversations (latest first): by status (linked, unresolved, archived; default not archived), application, or who it waits on ("which recruiters are waiting for my reply?" → awaiting us).',
  input: z.object({
    status: z.enum([...CONVERSATION_STATUSES, 'active', 'all']).default('active'),
    applicationId: z.string().optional(),
    awaiting: z.enum(AWAITING).optional(),
    limit: z.number().int().min(1).max(500).default(100),
  }),
  output: z.array(conversationRow),
  mutates: false,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const t = jobConversations;
    return ctx.db
      .select()
      .from(t)
      .where(
        and(
          isNull(t.deletedAt),
          input.status === 'all'
            ? undefined
            : input.status === 'active'
              ? sql`${t.status} <> 'archived'`
              : eq(t.status, input.status),
          input.applicationId ? eq(t.applicationId, input.applicationId) : undefined,
          input.awaiting ? eq(t.awaiting, input.awaiting) : undefined,
        ),
      )
      .orderBy(desc(sql`coalesce(${t.lastMessageAt}, ${t.createdAt})`))
      .limit(input.limit)
      .all();
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_job_conversations: typeof command;
  }
}
