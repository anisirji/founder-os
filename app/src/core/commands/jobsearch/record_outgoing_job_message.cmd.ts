import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobApplications } from '../../db/schema';
import { jobConversations, jobMessages, OUTGOING_CATEGORIES } from '../../db/tables/jobsearch';
import { checkActionAllowed } from '../../jobsearch/check';
import { mergeParticipants } from '../../jobsearch/conversations';
import {
  activeClaim,
  getOpportunity,
  logActivity,
  messageResource,
  touchApplication,
} from '../../jobsearch/records';
import { scrubOtp } from '../../jobsearch/scrub';
import { agentId, conversationRow, isoDateTime, JOBS_MCP_GROUP, messageRow, text } from './schemas';

const LIVE = new Set(['sending', 'sent', 'unknown']);
const NEXT: Record<string, string[]> = {
  draft: ['draft', 'sending', 'sent', 'failed'],
  sending: ['sent', 'unknown', 'failed'],
  unknown: ['sent', 'failed'],
  sent: [],
  failed: [],
};

const command = defineCommand({
  name: 'record_outgoing_job_message',
  description:
    'Record a reply / follow-up / outreach the AI drafts or sends: create it (draft or sending) BEFORE sending, then update it by id to sent (with the real message id) or unknown when sending timed out — check Sent mail before retrying. Agents must hold the claim "message:<conversationId>" (or "message:<applicationId>" / "message:<opportunityId>" for a new thread) and pass the policy check to send.',
  input: z.object({
    id: z.string().optional(),
    conversationId: z.string().nullish(),
    applicationId: z.string().nullish(),
    opportunityId: z.string().nullish(),
    category: z.enum(OUTGOING_CATEGORIES).optional(),
    status: z.enum(['draft', 'sending', 'sent', 'unknown', 'failed']),
    sourceSystem: text(40).toLowerCase().optional(),
    messageId: text(300).nullish(),
    threadId: text(300).nullish(),
    to: z.array(text(300)).max(20).optional(),
    subject: text(500).nullish(),
    summary: text(4000).optional(),
    sentAt: isoDateTime.nullish(),
    replyKind: text(60).nullish(),
    includesCommitment: z.boolean().default(false),
    agentId: agentId.nullish(),
  }),
  output: z.object({ message: messageRow, conversation: conversationRow }),
  mutates: true,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const existing = input.id ? ctx.getOrThrow(jobMessages, input.id) : null;
    if (existing && existing.direction !== 'out')
      throw new CommandError('validation_error', 'Not an outgoing message', 'id');
    if (existing && !NEXT[existing.status]?.includes(input.status))
      throw new CommandError('conflict', `Message is ${existing.status}; cannot become ${input.status}`);
    const category = input.category ?? existing?.category;
    if (!category) throw new CommandError('validation_error', 'category: Required', 'category');

    let conv = existing
      ? ctx.getOrThrow(jobConversations, existing.conversationId)
      : input.conversationId
        ? ctx.getOrThrow(jobConversations, input.conversationId)
        : null;
    if (!conv) {
      const app = input.applicationId ? ctx.getOrThrow(jobApplications, input.applicationId) : null;
      const opp = getOpportunity(ctx.db, input.opportunityId ?? app?.opportunityId);
      if (!app && !opp)
        throw new CommandError(
          'validation_error',
          'conversationId, applicationId or opportunityId is required',
          'conversationId',
        );
      if (!input.sourceSystem)
        throw new CommandError('validation_error', 'sourceSystem: Required for a new thread', 'sourceSystem');
      conv = ctx.insert(jobConversations, {
        sourceSystem: input.sourceSystem,
        threadId: input.threadId ?? null,
        subject: scrubOtp(input.subject ?? null),
        participants: mergeParticipants([], input.to ?? []),
        applicationId: app?.id ?? null,
        opportunityId: opp?.id ?? null,
        status: 'linked',
      });
    }

    const becomesLive = LIVE.has(input.status) && !(existing && LIVE.has(existing.status));
    if (becomesLive && ctx.actor !== 'user') {
      if (!input.agentId)
        throw new CommandError('validation_error', 'agentId: Required for agents', 'agentId');
      const key =
        existing || input.conversationId ? conv.id : (conv.applicationId ?? conv.opportunityId ?? conv.id);
      const resource = messageResource(key);
      const claim =
        activeClaim(ctx.db, resource, ctx.nowIso) ??
        activeClaim(ctx.db, messageResource(conv.id), ctx.nowIso);
      if (!claim || claim.agentId !== input.agentId)
        throw new CommandError(
          'conflict',
          claim ? `${resource} is claimed by ${claim.agentId}` : `Claim ${resource} first (claim_job_task)`,
        );
      const check = checkActionAllowed(
        ctx.db,
        {
          category,
          conversationId: category === 'reply' ? conv.id : null,
          applicationId: conv.applicationId,
          opportunityId: conv.opportunityId,
          agentId: input.agentId,
          context: { replyKind: input.replyKind, includesCommitment: input.includesCommitment },
        },
        ctx.nowIso,
      );
      if (!check.allowed) throw new CommandError('not_allowed', `${category} not allowed: ${check.reason}`);
    }

    const sentAt =
      input.status === 'sent' || input.status === 'sending' ? (input.sentAt ?? ctx.nowIso) : null;
    const message = existing
      ? ctx.update(jobMessages, existing.id, {
          status: input.status,
          ...(input.messageId !== undefined ? { messageId: input.messageId } : {}),
          ...(input.summary !== undefined ? { summary: scrubOtp(input.summary) } : {}),
          ...(input.subject !== undefined ? { subject: scrubOtp(input.subject) } : {}),
          ...(input.to ? { toAddresses: input.to } : {}),
          ...(sentAt && !existing.sentAt ? { sentAt } : {}),
          ...(input.status === 'sent' && input.sentAt ? { sentAt: input.sentAt } : {}),
        })
      : ctx.insert(jobMessages, {
          conversationId: conv.id,
          sourceSystem: input.sourceSystem ?? conv.sourceSystem,
          messageId: input.messageId ?? null,
          direction: 'out',
          status: input.status,
          category,
          sentAt,
          toAddresses: input.to ?? [],
          subject: scrubOtp(input.subject ?? null),
          summary: scrubOtp(input.summary ?? `${category.replace('_', '-')} message`),
          agentId: input.agentId ?? null,
        });
    if (input.status === 'sent') {
      conv = ctx.update(jobConversations, conv.id, {
        awaiting: 'them',
        replyDueAt: null,
        lastMessageAt: message.sentAt ?? ctx.nowIso,
        participants: mergeParticipants(conv.participants, message.toAddresses),
      });
      if (conv.applicationId)
        touchApplication(ctx, conv.applicationId, `Sent ${category.replace('_', '-')}: ${message.summary}`);
    }
    if (input.status !== 'draft')
      logActivity(ctx, {
        action: `message_${input.status}`,
        outcome:
          input.status === 'sent'
            ? 'succeeded'
            : input.status === 'unknown'
              ? 'uncertain'
              : input.status === 'failed'
                ? 'failed'
                : 'attempted',
        summary: `${category.replace('_', '-')} ${input.status}: ${message.summary}`.slice(0, 1000),
        agentId: input.agentId,
        applicationId: conv.applicationId,
        opportunityId: conv.opportunityId,
        resumePoint:
          input.status === 'unknown' ? 'Check Sent mail for this message before trying again' : null,
      });
    return { message, conversation: conv };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    record_outgoing_job_message: typeof command;
  }
}
