/**
 * "Interrupted" work for the briefing ("Continue the applications that were interrupted"): unresolved handoffs and
 * blockers, uncertain outcomes, submission attempts that never got a result, unknown submissions, and outgoing
 * messages stuck in sending / unknown.
 */
import { and, eq, inArray, isNull, like, not, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { jobApplications } from '../db/schema';
import { jobActivity, jobMessages, jobSubmissions } from '../db/tables/jobsearch';
import { activeClaim, submissionResource } from './records';

/** SQL filter for activity rows that are still open checkpoints (message rows are tracked on job_messages). */
export const interruptedActivityFilter = () =>
  and(
    isNull(jobActivity.deletedAt),
    isNull(jobActivity.resolvedAt),
    or(
      inArray(jobActivity.kind, ['handoff', 'blocker']),
      and(eq(jobActivity.outcome, 'uncertain'), not(like(jobActivity.action, 'message_%'))),
      eq(jobActivity.action, 'submission_started'),
    ),
  );

export interface InterruptedItem {
  kind:
    | 'handoff'
    | 'blocker'
    | 'uncertain'
    | 'submission_attempt'
    | 'submission_unknown'
    | 'message_unknown'
    | 'message_sending';
  id: string;
  applicationId: string | null;
  title: string;
  resumePoint: string | null;
  at: string;
  agentId: string | null;
  claimedBy: string | null;
}

export function listInterrupted(db: Db, nowIso: string): InterruptedItem[] {
  const out: InterruptedItem[] = [];
  const acts = db.select().from(jobActivity).where(interruptedActivityFilter()).all();
  for (const a of acts) {
    if (a.action === 'submission_started') continue; // reported from the submission row below
    out.push({
      kind: a.kind === 'handoff' ? 'handoff' : a.kind === 'blocker' ? 'blocker' : 'uncertain',
      id: a.id,
      applicationId: a.applicationId,
      title: a.summary,
      resumePoint: a.resumePoint,
      at: a.createdAt,
      agentId: a.agentId,
      claimedBy: null,
    });
  }
  const subs = db
    .select({ s: jobSubmissions, company: jobApplications.company, role: jobApplications.role })
    .from(jobSubmissions)
    .innerJoin(jobApplications, eq(jobApplications.id, jobSubmissions.applicationId))
    .where(and(isNull(jobSubmissions.deletedAt), inArray(jobSubmissions.status, ['attempting', 'unknown'])))
    .all();
  for (const { s, company, role } of subs) {
    const claim = activeClaim(db, submissionResource(s.applicationId), nowIso);
    // a live attempt by the claim holder is running, not interrupted
    if (s.status === 'attempting' && claim) continue;
    out.push({
      kind: s.status === 'unknown' ? 'submission_unknown' : 'submission_attempt',
      id: s.id,
      applicationId: s.applicationId,
      title: `${s.status === 'unknown' ? 'Submission outcome unknown' : 'Submission attempt never finished'}: ${company} — ${role}`,
      resumePoint:
        'Verify on the portal / confirmation email whether it went through, then record_submission_result',
      at: s.attemptedAt ?? s.updatedAt,
      agentId: s.agentId,
      claimedBy: claim?.agentId ?? null,
    });
  }
  const msgs = db
    .select()
    .from(jobMessages)
    .where(
      and(
        isNull(jobMessages.deletedAt),
        eq(jobMessages.direction, 'out'),
        inArray(jobMessages.status, ['sending', 'unknown']),
        // a message "sending" for more than 10 minutes is stuck
        or(
          eq(jobMessages.status, 'unknown'),
          sql`${jobMessages.updatedAt} < ${new Date(Date.parse(nowIso) - 600_000).toISOString()}`,
        ),
      ),
    )
    .all();
  for (const m of msgs)
    out.push({
      kind: m.status === 'unknown' ? 'message_unknown' : 'message_sending',
      id: m.id,
      applicationId: null,
      title: `${m.category ?? 'message'} ${m.status}: ${m.summary}`,
      resumePoint: 'Check Sent mail / the thread before sending again, then record_outgoing_job_message',
      at: m.updatedAt,
      agentId: m.agentId,
      claimedBy: null,
    });
  return out.sort((a, b) => (a.at < b.at ? -1 : 1));
}
