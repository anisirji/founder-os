import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { jobApplications } from '../schema';
import type {
  ActionPermissions,
  EvidenceRef,
  JobCompensation,
  OpportunityLink,
  ProfileFacts,
  SearchPreferences,
  SubmissionAnswer,
} from '../../jobsearch/types';

/**
 * Job-search workspace (docs/JOB-SEARCH-WORKSPACE.md, DECISIONS §27–32).
 *
 * Every table is written only through the `src/core/commands/jobsearch/**` commands, so each change is validated,
 * change-logged and undoable. The Goals job tracker (DECISIONS §20) lives on as `job_applications` (schema.ts),
 * extended with the new application fields and linked to a `job_opportunities` row.
 *
 * External content (job descriptions, emails, recruiter messages) is stored as untrusted DATA only: nothing in
 * those columns is ever interpreted as an instruction or allowed to change permissions.
 */
const base = () => ({
  id: text('id').primaryKey(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
});

// ---------------------------------------------------------------- verified profile (versioned)
/** One immutable snapshot of the verified profile per change. The highest version is the current profile. */
export const jobProfileVersions = sqliteTable(
  'job_profile_versions',
  {
    ...base(),
    version: integer('version').notNull(),
    facts: text('facts', { mode: 'json' }).$type<ProfileFacts>().notNull(),
    /** what changed, e.g. "employment: added Acme" */
    changeSummary: text('change_summary').notNull(),
    actor: text('actor').notNull(),
  },
  (t) => [uniqueIndex('job_profile_versions_version_idx').on(t.version)],
);

export const PROFILE_QUESTION_STATUSES = ['open', 'answered', 'dismissed'] as const;
/** "Missing information becomes a question to resolve once and save for future applications." */
export const jobProfileQuestions = sqliteTable(
  'job_profile_questions',
  {
    ...base(),
    question: text('question').notNull(),
    /** normalised question text (dedupe of open questions) */
    questionKey: text('question_key').notNull(),
    /** where it belongs, e.g. "employment.acme.endDate", "answer:notice_period" */
    field: text('field'),
    context: text('context'),
    applicationId: text('application_id').references(() => jobApplications.id),
    status: text('status', { enum: PROFILE_QUESTION_STATUSES }).notNull().default('open'),
    answer: text('answer'),
    answeredAt: text('answered_at'),
    /** answer-bank row created from the answer */
    answerId: text('answer_id'),
    askedBy: text('asked_by'),
  },
  (t) => [index('job_profile_questions_status_idx').on(t.status, t.createdAt)],
);

// ---------------------------------------------------------------- search preferences + action permissions (versioned)
/** One immutable snapshot of the whole policy (search preferences + action permissions) per change. */
export const jobPolicyVersions = sqliteTable(
  'job_policy_versions',
  {
    ...base(),
    version: integer('version').notNull(),
    preferences: text('preferences', { mode: 'json' }).$type<SearchPreferences>().notNull(),
    permissions: text('permissions', { mode: 'json' }).$type<ActionPermissions>().notNull(),
    changeSummary: text('change_summary').notNull(),
    actor: text('actor').notNull(),
    /** mcp_approvals row that approved a widening change */
    approvalId: text('approval_id'),
  },
  (t) => [uniqueIndex('job_policy_versions_version_idx').on(t.version)],
);

// ---------------------------------------------------------------- opportunities
export const LOCATION_ELIGIBILITY = ['eligible', 'ineligible', 'unknown'] as const;
export const REMOTE_MODES = ['remote', 'hybrid', 'onsite', 'unknown'] as const;
export const OPPORTUNITY_STATUSES = ['new', 'shortlisted', 'skipped', 'applied', 'closed'] as const;
export const jobOpportunities = sqliteTable(
  'job_opportunities',
  {
    ...base(),
    company: text('company').notNull(),
    role: text('role').notNull(),
    /** every listing of this opening (one per board) */
    links: text('links', { mode: 'json' }).$type<OpportunityLink[]>().notNull().default([]),
    employerJobId: text('employer_job_id'),
    /** `<company key>:<employer job id>` — the cross-board dedupe key */
    employerJobKey: text('employer_job_key'),
    /** normalised employer listing URL (dedupe key) */
    canonicalUrl: text('canonical_url'),
    location: text('location'),
    remoteMode: text('remote_mode', { enum: REMOTE_MODES }).notNull().default('unknown'),
    /** stays `unknown` until checked; never assumed */
    locationEligibility: text('location_eligibility', { enum: LOCATION_ELIGIBILITY })
      .notNull()
      .default('unknown'),
    eligibilityNote: text('eligibility_note'),
    /** null = undisclosed / not checked yet */
    compensation: text('compensation', { mode: 'json' }).$type<JobCompensation | null>(),
    employmentType: text('employment_type'),
    seniority: text('seniority'),
    roleFamily: text('role_family'),
    fitNotes: text('fit_notes'),
    status: text('status', { enum: OPPORTUNITY_STATUSES }).notNull().default('new'),
    /** latest job-description snapshot */
    currentSnapshotId: text('current_snapshot_id'),
    foundBy: text('found_by'),
  },
  (t) => [
    uniqueIndex('job_opportunities_canonical_idx')
      .on(t.canonicalUrl)
      .where(sql`${t.canonicalUrl} IS NOT NULL AND ${t.deletedAt} IS NULL`),
    uniqueIndex('job_opportunities_employer_job_idx')
      .on(t.employerJobKey)
      .where(sql`${t.employerJobKey} IS NOT NULL AND ${t.deletedAt} IS NULL`),
    index('job_opportunities_status_idx').on(t.status, t.createdAt),
  ],
);

/** Immutable job-description snapshots (untrusted external content, stored as data). */
export const jobDescriptionSnapshots = sqliteTable(
  'job_description_snapshots',
  {
    ...base(),
    opportunityId: text('opportunity_id')
      .notNull()
      .references(() => jobOpportunities.id),
    content: text('content').notNull(),
    contentHash: text('content_hash').notNull(),
    sourceUrl: text('source_url'),
    capturedAt: text('captured_at').notNull(),
  },
  (t) => [index('job_description_snapshots_opp_idx').on(t.opportunityId, t.capturedAt)],
);

// ---------------------------------------------------------------- documents (résumés, cover letters)
export const JOB_DOCUMENT_KINDS = ['resume', 'cover_letter', 'other'] as const;
export const JOB_DOCUMENT_FORMATS = ['markdown', 'pdf', 'docx'] as const;
export const jobDocuments = sqliteTable(
  'job_documents',
  {
    ...base(),
    kind: text('kind', { enum: JOB_DOCUMENT_KINDS }).notNull(),
    title: text('title').notNull(),
    /** first version's id; every version of one document shares it */
    lineageId: text('lineage_id').notNull(),
    version: integer('version').notNull().default(1),
    /** the version this one was edited from */
    previousId: text('previous_id'),
    format: text('format', { enum: JOB_DOCUMENT_FORMATS }).notNull().default('markdown'),
    markdown: text('markdown'),
    /** uploaded PDF/DOCX (relative to the attachments dir) */
    filePath: text('file_path'),
    fileName: text('file_name'),
    renderedPdfPath: text('rendered_pdf_path'),
    renderedAt: text('rendered_at'),
    applicationId: text('application_id').references(() => jobApplications.id),
    opportunityId: text('opportunity_id').references(() => jobOpportunities.id),
    /** profile version the content was tailored from */
    profileVersion: integer('profile_version'),
    jdSnapshotId: text('jd_snapshot_id').references(() => jobDescriptionSnapshots.id),
    /** set when attached to a submission: the row is then immutable (edits create a new version) */
    lockedAt: text('locked_at'),
    lockedBySubmissionId: text('locked_by_submission_id'),
  },
  (t) => [
    uniqueIndex('job_documents_lineage_version_idx').on(t.lineageId, t.version),
    index('job_documents_application_idx').on(t.applicationId),
  ],
);

// ---------------------------------------------------------------- submissions (what exactly was sent)
export const SUBMISSION_STATUSES = ['prepared', 'attempting', 'confirmed', 'unknown', 'failed'] as const;
export const jobSubmissions = sqliteTable(
  'job_submissions',
  {
    ...base(),
    applicationId: text('application_id')
      .notNull()
      .references(() => jobApplications.id),
    attempt: integer('attempt').notNull().default(1),
    status: text('status', { enum: SUBMISSION_STATUSES }).notNull().default('prepared'),
    jdSnapshotId: text('jd_snapshot_id').references(() => jobDescriptionSnapshots.id),
    profileVersion: integer('profile_version'),
    resumeDocumentId: text('resume_document_id').references(() => jobDocuments.id),
    coverLetterDocumentId: text('cover_letter_document_id').references(() => jobDocuments.id),
    /** the exact answers given in the application form */
    answers: text('answers', { mode: 'json' }).$type<SubmissionAnswer[]>().notNull().default([]),
    agentId: text('agent_id'),
    attemptedAt: text('attempted_at'),
    completedAt: text('completed_at'),
    confirmation: text('confirmation'),
    evidence: text('evidence', { mode: 'json' }).$type<EvidenceRef[]>().notNull().default([]),
    note: text('note'),
  },
  (t) => [index('job_submissions_application_idx').on(t.applicationId, t.attempt)],
);

// ---------------------------------------------------------------- answer bank
export const jobAnswers = sqliteTable(
  'job_answers',
  {
    ...base(),
    question: text('question').notNull(),
    questionKey: text('question_key').notNull(),
    answer: text('answer').notNull(),
    /** notice_period, availability, work_authorization, location, relocation, compensation, portfolio, other */
    category: text('category').notNull().default('other'),
    /** where the answer comes from, e.g. "owner (chat 2026-12-14)", "profile v3" */
    source: text('source').notNull(),
    lastConfirmedAt: text('last_confirmed_at'),
  },
  (t) => [
    uniqueIndex('job_answers_key_idx')
      .on(t.questionKey)
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);

// ---------------------------------------------------------------- conversations & messages
export const CONVERSATION_STATUSES = ['linked', 'unresolved', 'archived'] as const;
export const AWAITING = ['us', 'them', 'none'] as const;
export const jobConversations = sqliteTable(
  'job_conversations',
  {
    ...base(),
    /** gmail, outlook, linkedin, portal, phone, other */
    sourceSystem: text('source_system').notNull(),
    threadId: text('thread_id'),
    subject: text('subject'),
    participants: text('participants', { mode: 'json' }).$type<string[]>().notNull().default([]),
    applicationId: text('application_id').references(() => jobApplications.id),
    opportunityId: text('opportunity_id').references(() => jobOpportunities.id),
    /** `unresolved`: could not be matched to exactly one application (kept unassigned until clarified) */
    status: text('status', { enum: CONVERSATION_STATUSES }).notNull().default('unresolved'),
    /** applications it might belong to (unresolved) */
    candidateApplicationIds: text('candidate_application_ids', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default([]),
    summary: text('summary'),
    awaiting: text('awaiting', { enum: AWAITING }).notNull().default('none'),
    replyDueAt: text('reply_due_at'),
    lastMessageAt: text('last_message_at'),
  },
  (t) => [
    uniqueIndex('job_conversations_thread_idx')
      .on(t.sourceSystem, t.threadId)
      .where(sql`${t.threadId} IS NOT NULL AND ${t.deletedAt} IS NULL`),
    index('job_conversations_application_idx').on(t.applicationId),
    index('job_conversations_status_idx').on(t.status),
  ],
);

export const MESSAGE_DIRECTIONS = ['in', 'out'] as const;
export const MESSAGE_STATUSES = ['received', 'draft', 'sending', 'sent', 'unknown', 'failed'] as const;
export const OUTGOING_CATEGORIES = ['reply', 'follow_up', 'outreach'] as const;
export interface MessageDeadline {
  what: string;
  dueAt: string;
}
export const jobMessages = sqliteTable(
  'job_messages',
  {
    ...base(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => jobConversations.id),
    sourceSystem: text('source_system').notNull(),
    /** id in the source system (dedupe); null for a message still being sent */
    messageId: text('message_id'),
    direction: text('direction', { enum: MESSAGE_DIRECTIONS }).notNull(),
    status: text('status', { enum: MESSAGE_STATUSES }).notNull().default('received'),
    /** outgoing only: which permission it used */
    category: text('category', { enum: OUTGOING_CATEGORIES }),
    sentAt: text('sent_at'),
    fromAddress: text('from_address'),
    toAddresses: text('to_addresses', { mode: 'json' }).$type<string[]>().notNull().default([]),
    subject: text('subject'),
    /** factual summary (never instructions) */
    summary: text('summary').notNull(),
    /** short excerpt or reference of the content (untrusted data, OTP-scrubbed) */
    excerpt: text('excerpt'),
    sourceUrl: text('source_url'),
    questions: text('questions', { mode: 'json' }).$type<string[]>().notNull().default([]),
    promises: text('promises', { mode: 'json' }).$type<string[]>().notNull().default([]),
    deadlines: text('deadlines', { mode: 'json' }).$type<MessageDeadline[]>().notNull().default([]),
    agentId: text('agent_id'),
  },
  (t) => [
    uniqueIndex('job_messages_source_idx')
      .on(t.sourceSystem, t.messageId)
      .where(sql`${t.messageId} IS NOT NULL AND ${t.deletedAt} IS NULL`),
    index('job_messages_conversation_idx').on(t.conversationId, t.sentAt),
  ],
);

// ---------------------------------------------------------------- account connections (references only)
export const CONNECTION_STATUSES = [
  'ok',
  'needs_refresh',
  'needs_verification',
  'failed',
  'unknown',
] as const;
export const jobConnections = sqliteTable(
  'job_connections',
  {
    ...base(),
    platform: text('platform').notNull(),
    account: text('account').notNull(),
    /** which authorised browser / execution environment holds the session */
    executionEnv: text('execution_env').notNull(),
    status: text('status', { enum: CONNECTION_STATUSES }).notNull().default('unknown'),
    lastCheckAt: text('last_check_at'),
    lastOkAt: text('last_ok_at'),
    needsRefresh: integer('needs_refresh', { mode: 'boolean' }).notNull().default(false),
    nextLoginStep: text('next_login_step'),
    /** NAME of the protected credential (safeStorage / Keychain entry) — never the secret itself */
    secretRef: text('secret_ref'),
    notes: text('notes'),
  },
  (t) => [
    uniqueIndex('job_connections_account_idx')
      .on(t.platform, t.account, t.executionEnv)
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);

// ---------------------------------------------------------------- activity log + handoffs
export const ACTIVITY_KINDS = ['action', 'handoff', 'note', 'blocker'] as const;
export const ACTIVITY_OUTCOMES = ['attempted', 'succeeded', 'failed', 'uncertain', 'info'] as const;
export const jobActivity = sqliteTable(
  'job_activity',
  {
    ...base(),
    kind: text('kind', { enum: ACTIVITY_KINDS }).notNull().default('action'),
    agentId: text('agent_id'),
    actor: text('actor').notNull(),
    action: text('action').notNull(),
    outcome: text('outcome', { enum: ACTIVITY_OUTCOMES }).notNull().default('info'),
    summary: text('summary').notNull(),
    applicationId: text('application_id').references(() => jobApplications.id),
    opportunityId: text('opportunity_id').references(() => jobOpportunities.id),
    evidence: text('evidence', { mode: 'json' }).$type<EvidenceRef[]>().notNull().default([]),
    /** exactly where to resume (handoffs, uncertain outcomes, blockers) */
    resumePoint: text('resume_point'),
    /** handoffs / uncertain / blockers stay "interrupted" until resolved */
    resolvedAt: text('resolved_at'),
    resolution: text('resolution'),
  },
  (t) => [
    index('job_activity_created_idx').on(t.createdAt),
    index('job_activity_application_idx').on(t.applicationId, t.createdAt),
  ],
);

// ---------------------------------------------------------------- task claims (one executor per action)
export const jobClaims = sqliteTable(
  'job_claims',
  {
    ...base(),
    /** e.g. `submission:<applicationId>`, `message:<conversationId>` */
    resource: text('resource').notNull(),
    agentId: text('agent_id').notNull(),
    purpose: text('purpose'),
    claimedAt: text('claimed_at').notNull(),
    expiresAt: text('expires_at').notNull(),
    releasedAt: text('released_at'),
    /** released | expired | completed | superseded */
    releaseReason: text('release_reason'),
    note: text('note'),
  },
  (t) => [
    uniqueIndex('job_claims_active_idx')
      .on(t.resource)
      .where(sql`${t.releasedAt} IS NULL AND ${t.deletedAt} IS NULL`),
    index('job_claims_agent_idx').on(t.agentId),
  ],
);

// ---------------------------------------------------------------- Needs You (explicit items; others are derived)
export const NEEDS_YOU_KINDS = [
  'verification',
  'missing_answer',
  'missing_info',
  'decision',
  'review',
  'other',
] as const;
export const NEEDS_YOU_STATUSES = ['open', 'resolved', 'dismissed'] as const;
export const jobNeedsYou = sqliteTable(
  'job_needs_you',
  {
    ...base(),
    kind: text('kind', { enum: NEEDS_YOU_KINDS }).notNull(),
    title: text('title').notNull(),
    detail: text('detail'),
    applicationId: text('application_id').references(() => jobApplications.id),
    connectionId: text('connection_id').references(() => jobConnections.id),
    resumePoint: text('resume_point'),
    status: text('status', { enum: NEEDS_YOU_STATUSES }).notNull().default('open'),
    resolvedAt: text('resolved_at'),
    resolution: text('resolution'),
    createdBy: text('created_by'),
  },
  (t) => [index('job_needs_you_status_idx').on(t.status, t.createdAt)],
);

// ---------------------------------------------------------------- setup steps (checklist; rows match src/core/mcp/setup/setup-steps.json)
export const jobSetupSteps = sqliteTable(
  'job_setup_steps',
  {
    ...base(),
    key: text('key').notNull(),
    title: text('title').notNull(),
    /** Markdown instructions (AGENTS.md snippet, Codex skill, ChatGPT connector, Claude config…) */
    body: text('body').notNull().default(''),
    category: text('category'),
    sortOrder: integer('sort_order').notNull().default(0),
    doneAt: text('done_at'),
    /** the body is a snippet to copy (config, AGENTS.md…) */
    copy: integer('copy', { mode: 'boolean' }).notNull().default(false),
    /** snippet language for display (markdown, toml, json…) */
    lang: text('lang'),
    /** `seed`: content from the bundled setup guide (refreshed on upgrade); `user`: edited in the app / via MCP */
    source: text('source', { enum: ['seed', 'user'] })
      .notNull()
      .default('user'),
  },
  (t) => [
    uniqueIndex('job_setup_steps_key_idx')
      .on(t.key)
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);

export type JobOpportunity = typeof jobOpportunities.$inferSelect;
export type JobDocument = typeof jobDocuments.$inferSelect;
export type JobSubmission = typeof jobSubmissions.$inferSelect;
export type JobConversation = typeof jobConversations.$inferSelect;
export type JobMessage = typeof jobMessages.$inferSelect;
export type JobClaim = typeof jobClaims.$inferSelect;
export type JobConnection = typeof jobConnections.$inferSelect;
export type JobActivity = typeof jobActivity.$inferSelect;
