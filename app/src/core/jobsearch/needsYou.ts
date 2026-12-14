/**
 * Needs You queue (brief §5/§7): explicit items (job_needs_you) plus items derived from the records — open
 * missing-information questions, unresolved conversations, unknown submission outcomes, connections that need
 * a login/verification, and pending owner approvals of job-policy changes.
 */
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { Db } from '../db/client';
import { jobApplications } from '../db/schema';
import {
  jobConnections,
  jobConversations,
  jobNeedsYou,
  jobProfileQuestions,
  jobSubmissions,
} from '../db/tables/jobsearch';
import { mcpApprovals } from '../db/tables/mcp';

export interface NeedsYouItem {
  /** `explicit` items are rows in job_needs_you (resolve with resolve_job_needs_you) */
  source: 'explicit' | 'question' | 'conversation' | 'submission' | 'connection' | 'approval';
  /** id of the row to act on (needs-you row, question, conversation, submission, connection, approval) */
  id: string;
  kind: string;
  title: string;
  detail: string | null;
  applicationId: string | null;
  resumePoint: string | null;
  createdAt: string;
  /** what resolves it */
  action: string;
}

export function listNeedsYou(db: Db): NeedsYouItem[] {
  const out: NeedsYouItem[] = [];
  const explicit = db
    .select()
    .from(jobNeedsYou)
    .where(and(isNull(jobNeedsYou.deletedAt), eq(jobNeedsYou.status, 'open')))
    .orderBy(desc(jobNeedsYou.createdAt))
    .all();
  // a connection with its own open item (e.g. "Complete verification") is not listed twice
  const coveredConnections = new Set(explicit.map((n) => n.connectionId).filter(Boolean));
  for (const n of explicit)
    out.push({
      source: 'explicit',
      id: n.id,
      kind: n.kind,
      title: n.title,
      detail: n.detail,
      applicationId: n.applicationId,
      resumePoint: n.resumePoint,
      createdAt: n.createdAt,
      action: 'resolve_job_needs_you',
    });
  for (const q of db
    .select()
    .from(jobProfileQuestions)
    .where(and(isNull(jobProfileQuestions.deletedAt), eq(jobProfileQuestions.status, 'open')))
    .all())
    out.push({
      source: 'question',
      id: q.id,
      kind: q.field?.startsWith('answer') ? 'missing_answer' : 'missing_info',
      title: q.question,
      detail: q.context,
      applicationId: q.applicationId,
      resumePoint: null,
      createdAt: q.createdAt,
      action: 'resolve_profile_question',
    });
  for (const c of db
    .select()
    .from(jobConversations)
    .where(and(isNull(jobConversations.deletedAt), eq(jobConversations.status, 'unresolved')))
    .all())
    out.push({
      source: 'conversation',
      id: c.id,
      kind: 'unmatched_message',
      title: `Which application is this about? ${c.subject ?? c.summary ?? c.sourceSystem}`.slice(0, 300),
      detail: c.candidateApplicationIds.length
        ? `${c.candidateApplicationIds.length} possible applications`
        : null,
      applicationId: null,
      resumePoint: null,
      createdAt: c.createdAt,
      action: 'link_job_conversation',
    });
  for (const { s, company, role } of db
    .select({ s: jobSubmissions, company: jobApplications.company, role: jobApplications.role })
    .from(jobSubmissions)
    .innerJoin(jobApplications, eq(jobApplications.id, jobSubmissions.applicationId))
    .where(and(isNull(jobSubmissions.deletedAt), eq(jobSubmissions.status, 'unknown')))
    .all())
    out.push({
      source: 'submission',
      id: s.id,
      kind: 'verify_submission',
      title: `Check whether the application to ${company} — ${role} went through`,
      detail: s.note,
      applicationId: s.applicationId,
      resumePoint: 'Verify on the portal or in email, then record the result',
      createdAt: s.updatedAt,
      action: 'record_submission_result',
    });
  for (const c of db
    .select()
    .from(jobConnections)
    .where(
      and(
        isNull(jobConnections.deletedAt),
        inArray(jobConnections.status, ['needs_refresh', 'needs_verification', 'failed']),
      ),
    )
    .all()) {
    if (coveredConnections.has(c.id)) continue;
    out.push({
      source: 'connection',
      id: c.id,
      kind: c.status === 'needs_verification' ? 'verification' : 'login',
      title: `${c.status === 'needs_verification' ? 'Complete verification' : 'Log in again'} for ${c.platform} (${c.account})`,
      detail: c.nextLoginStep,
      applicationId: null,
      resumePoint: c.nextLoginStep,
      createdAt: c.lastCheckAt ?? c.updatedAt,
      action: 'record_job_connection_check',
    });
  }
  for (const a of db
    .select()
    .from(mcpApprovals)
    .where(
      and(
        isNull(mcpApprovals.deletedAt),
        eq(mcpApprovals.status, 'pending'),
        eq(mcpApprovals.command, 'apply_job_policy_change'),
      ),
    )
    .all())
    out.push({
      source: 'approval',
      id: a.id,
      kind: 'approval',
      title: a.summary,
      detail: 'An AI asked to widen the job-search policy',
      applicationId: null,
      resumePoint: null,
      createdAt: a.createdAt,
      action: 'decide_mcp_approval',
    });
  return out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}
