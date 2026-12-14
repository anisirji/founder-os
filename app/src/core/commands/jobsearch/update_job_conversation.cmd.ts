import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { AWAITING, jobConversations } from '../../db/tables/jobsearch';
import { scrubOtp } from '../../jobsearch/scrub';
import { conversationRow, isoDateTime, JOBS_MCP_GROUP, text } from './schemas';

const command = defineCommand({
  name: 'update_job_conversation',
  description:
    'Change a conversation: factual summary, who it waits on (us/them/none), reply due date, or archive it.',
  input: z.object({
    id: z.string().min(1),
    summary: text(1000).nullish(),
    awaiting: z.enum(AWAITING).optional(),
    replyDueAt: isoDateTime.nullish(),
    archived: z.boolean().optional(),
  }),
  output: conversationRow,
  mutates: true,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const conv = ctx.getOrThrow(jobConversations, input.id);
    return ctx.update(jobConversations, conv.id, {
      ...(input.summary !== undefined ? { summary: scrubOtp(input.summary) } : {}),
      ...(input.awaiting !== undefined ? { awaiting: input.awaiting } : {}),
      ...(input.replyDueAt !== undefined ? { replyDueAt: input.replyDueAt } : {}),
      ...(input.archived === true ? { status: 'archived' as const } : {}),
      ...(input.archived === false && conv.status === 'archived'
        ? { status: conv.applicationId ? ('linked' as const) : ('unresolved' as const) }
        : {}),
    });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    update_job_conversation: typeof command;
  }
}
