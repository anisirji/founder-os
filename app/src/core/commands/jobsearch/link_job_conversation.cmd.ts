import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobConversations } from '../../db/tables/jobsearch';
import { linkConversation } from '../../jobsearch/conversations';
import { logActivity, touchApplication } from '../../jobsearch/records';
import { conversationRow, JOBS_MCP_GROUP } from './schemas';

const command = defineCommand({
  name: 'link_job_conversation',
  description:
    'Link a conversation (usually an "unresolved" one) to the one application it belongs to, once that is clear.',
  input: z.object({ conversationId: z.string().min(1), applicationId: z.string().min(1) }),
  output: conversationRow,
  mutates: true,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const conv = ctx.getOrThrow(jobConversations, input.conversationId);
    if (conv.applicationId === input.applicationId && conv.status === 'linked') return conv;
    if (
      conv.status === 'linked' &&
      conv.applicationId &&
      conv.applicationId !== input.applicationId &&
      ctx.actor !== 'user'
    )
      throw new CommandError(
        'conflict',
        `Conversation is already linked to application ${conv.applicationId}`,
      );
    const row = linkConversation(ctx, conv, input.applicationId);
    touchApplication(
      ctx,
      input.applicationId,
      `Conversation linked: ${conv.subject ?? conv.summary ?? conv.sourceSystem}`,
    );
    logActivity(ctx, {
      action: 'conversation_linked',
      outcome: 'succeeded',
      summary: `Linked ${conv.sourceSystem} conversation "${conv.subject ?? ''}"`,
      applicationId: input.applicationId,
    });
    return row;
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    link_job_conversation: typeof command;
  }
}
