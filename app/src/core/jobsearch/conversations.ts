/** Conversation helpers shared by the message commands. */
import type { Ctx } from '../bus/types';
import { jobApplications } from '../db/schema';
import { jobConversations, type JobConversation } from '../db/tables/jobsearch';
import { applyApplicationEffects, getApplication, touchApplication } from './records';

export function mergeParticipants(a: string[], b: (string | null | undefined)[]): string[] {
  const seen = new Set(a.map((x) => x.toLowerCase()));
  const out = [...a];
  for (const x of b) {
    const v = x?.trim();
    if (v && !seen.has(v.toLowerCase())) {
      seen.add(v.toLowerCase());
      out.push(v);
    }
  }
  return out.slice(0, 50);
}

/**
 * An inbound message on a linked application: record the event, close the open follow-up (the reply arrived),
 * and pull the earliest deadline into the next action.
 */
export function applyInboundToApplication(
  ctx: Ctx,
  conv: JobConversation,
  msg: {
    summary: string;
    from: string | null;
    questions: string[];
    deadlines: { what: string; dueAt: string }[];
  },
) {
  if (!conv.applicationId) return;
  const app = getApplication(ctx.db, conv.applicationId);
  if (!app) return;
  const due = [...msg.deadlines].sort((a, b) => (a.dueAt < b.dueAt ? -1 : 1))[0];
  const patch: Partial<typeof jobApplications.$inferInsert> = { followUpAt: null };
  if (due && (!app.nextActionDueAt || due.dueAt < app.nextActionDueAt)) {
    patch.nextAction = `Reply: ${msg.questions[0] ?? due.what}`.slice(0, 500);
    patch.nextActionDueAt = due.dueAt;
  } else if (msg.questions.length && !app.nextAction) {
    patch.nextAction = `Reply: ${msg.questions[0]}`.slice(0, 500);
  }
  const row = touchApplication(ctx, app.id, `Message from ${msg.from ?? 'them'}: ${msg.summary}`, patch);
  applyApplicationEffects(ctx, app, row);
}

export function linkConversation(ctx: Ctx, conv: JobConversation, applicationId: string): JobConversation {
  const app = ctx.getOrThrow(jobApplications, applicationId);
  return ctx.update(jobConversations, conv.id, {
    applicationId: app.id,
    opportunityId: conv.opportunityId ?? app.opportunityId,
    status: 'linked',
    candidateApplicationIds: [],
  });
}
