/**
 * Shared input/output shapes of the job-search commands (DECISIONS §27–32).
 *
 * MCP: every jobs command carries `mcpGroup: 'jobs'` (DECISIONS §29 "everything doable through MCP"); the MCP
 * layer includes tools by group. Output rows are typed with `z.custom<Row>()` (typed for the renderer, not
 * re-validated: they come straight from the DB).
 */
import { z } from 'zod';
import type { jobApplications } from '../../db/schema';
import type {
  JobActivity,
  JobClaim,
  JobConnection,
  JobConversation,
  JobDocument,
  JobMessage,
  JobOpportunity,
  JobSubmission,
  jobAnswers,
  jobDescriptionSnapshots,
  jobNeedsYou,
  jobProfileQuestions,
  jobSetupSteps,
} from '../../db/tables/jobsearch';
import { evidenceRefSchema, jobCompensationSchema, opportunityLinkSchema } from '../../jobsearch/types';

export const JOBS_MCP_GROUP = 'jobs';

export const applicationRow = z.custom<typeof jobApplications.$inferSelect>();
export const opportunityRow = z.custom<JobOpportunity>();
export const snapshotRow = z.custom<typeof jobDescriptionSnapshots.$inferSelect>();
export const documentRow = z.custom<JobDocument>();
export const submissionRow = z.custom<JobSubmission>();
export const answerRow = z.custom<typeof jobAnswers.$inferSelect>();
export const conversationRow = z.custom<JobConversation>();
export const messageRow = z.custom<JobMessage>();
export const connectionRow = z.custom<JobConnection>();
export const activityRow = z.custom<JobActivity>();
export const claimRow = z.custom<JobClaim>();
export const needsYouRow = z.custom<typeof jobNeedsYou.$inferSelect>();
export const questionRow = z.custom<typeof jobProfileQuestions.$inferSelect>();
export const setupStepRow = z.custom<typeof jobSetupSteps.$inferSelect>();

export const idInput = z.object({ id: z.string().min(1) });
/** agent identity for claims and the activity log, e.g. "codex", "chatgpt", "claude-code" */
export const agentId = z.string().trim().min(1).max(64);
export const isoDateTime = z
  .string()
  .refine(
    (s) => /^\d{4}-\d{2}-\d{2}(T.*)?$/.test(s) && !Number.isNaN(Date.parse(s)),
    'Use an ISO date or date-time',
  )
  .transform((s) => new Date(s).toISOString());
export const text = (max: number) => z.string().trim().max(max);
export const evidenceList = z.array(evidenceRefSchema).max(20);
export { evidenceRefSchema, jobCompensationSchema, opportunityLinkSchema };

/** fields an agent may set on an opportunity (create or update) */
export const opportunityFields = {
  location: text(300).nullish(),
  remoteMode: z.enum(['remote', 'hybrid', 'onsite', 'unknown']).optional(),
  locationEligibility: z.enum(['eligible', 'ineligible', 'unknown']).optional(),
  eligibilityNote: text(1000).nullish(),
  /** null = undisclosed */
  compensation: jobCompensationSchema.nullish(),
  employmentType: text(60).nullish(),
  seniority: text(60).nullish(),
  roleFamily: text(100).nullish(),
  fitNotes: text(4000).nullish(),
};

/** Result of a policy-changing command. */
export const policyChangeResult = z.object({
  status: z.enum(['applied', 'pending_approval', 'unchanged']),
  version: z.number().int(),
  widenings: z.array(z.string()),
  approvalId: z.string().nullable(),
  message: z.string(),
});

export type ApplicationRow = typeof jobApplications.$inferSelect;
export const applicationWithProgress = z.custom<ApplicationRow & { progressLogged: number }>();
