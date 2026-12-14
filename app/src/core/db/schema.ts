/**
 * Complete Drizzle schema for Founder OS (SPEC §3).
 *
 * Conventions:
 * - Every table has `id` (ulid), `created_at`, `updated_at` (UTC ISO strings) and `deleted_at` (soft delete).
 * - Column names are snake_case in SQL, camelCase in TypeScript.
 * - Booleans are INTEGER 0/1 (`mode: 'boolean'`), JSON is TEXT (`mode: 'json'`).
 * - Changing this file REQUIRES a new SQL migration in ./migrations (see docs/CONVENTIONS.md).
 *   `tests/unit/db/schema-drift.test.ts` fails when schema.ts and the migrations disagree.
 * - The FTS5 table `fts_docs` is not expressible in Drizzle; use helpers in ./fts.ts.
 */
import { sql } from 'drizzle-orm';
import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

const base = () => ({
  id: text('id').primaryKey(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
});

export const ACTORS = ['user', 'ai', 'mcp', 'import', 'system'] as const;
export type Actor = (typeof ACTORS)[number];

// ---------------------------------------------------------------- projects & goals
export const PROJECT_AREAS = ['career', 'business'] as const;
/** DECISIONS §16: max 3 active "missions" (warn, don't block) */
export const PROJECT_STATUSES = ['active', 'queued', 'frozen'] as const;
export const projects = sqliteTable('projects', {
  ...base(),
  name: text('name').notNull(),
  color: text('color').notNull(),
  area: text('area', { enum: PROJECT_AREAS }).notNull(),
  archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
  status: text('status', { enum: PROJECT_STATUSES }).notNull().default('active'),
});

export const GOAL_KINDS = ['binary', 'numeric'] as const;
export const GOAL_STATUSES = ['active', 'done', 'paused', 'dropped'] as const;
export const goals = sqliteTable(
  'goals',
  {
    ...base(),
    title: text('title').notNull(),
    projectId: text('project_id').references(() => projects.id),
    outcomeDefinition: text('outcome_definition'),
    kind: text('kind', { enum: GOAL_KINDS }).notNull().default('binary'),
    targetValue: real('target_value'),
    currentValue: real('current_value').notNull().default(0),
    unit: text('unit'),
    deadline: text('deadline'),
    weeklyCommitMinutes: integer('weekly_commit_minutes'),
    status: text('status', { enum: GOAL_STATUSES }).notNull().default('active'),
  },
  (t) => [index('goals_project_idx').on(t.projectId), index('goals_status_idx').on(t.status)],
);

export const goalProgress = sqliteTable(
  'goal_progress',
  {
    ...base(),
    goalId: text('goal_id')
      .notNull()
      .references(() => goals.id),
    date: text('date').notNull(),
    valueDelta: real('value_delta').notNull().default(0),
    note: text('note'),
    /** id of the task / inbox item / activity interval that evidences this progress */
    evidenceRef: text('evidence_ref'),
    /** progress logged against a leading indicator (optional) */
    indicatorId: text('indicator_id').references(() => goalIndicators.id),
  },
  (t) => [
    index('goal_progress_goal_idx').on(t.goalId, t.date),
    index('goal_progress_indicator_idx').on(t.indicatorId),
  ],
);

export const goalIndicators = sqliteTable(
  'goal_indicators',
  {
    ...base(),
    goalId: text('goal_id')
      .notNull()
      .references(() => goals.id),
    name: text('name').notNull(),
    weeklyTarget: real('weekly_target'),
  },
  (t) => [index('goal_indicators_goal_idx').on(t.goalId)],
);

// ---------------------------------------------------------------- tasks
/** `parked` = "Not now" list, reviewed Saturday (DECISIONS §16) */
export const TASK_STATUSES = ['inbox', 'todo', 'doing', 'done', 'dropped', 'parked'] as const;
export const tasks = sqliteTable(
  'tasks',
  {
    ...base(),
    title: text('title').notNull(),
    nextAction: text('next_action'),
    doneWhen: text('done_when'),
    projectId: text('project_id').references(() => projects.id),
    goalId: text('goal_id').references(() => goals.id),
    estimateMin: integer('estimate_min'),
    /** 1 (highest) – 4 (lowest) */
    priority: integer('priority').notNull().default(3),
    dueAt: text('due_at'),
    status: text('status', { enum: TASK_STATUSES }).notNull().default('todo'),
    /** blocked on something external (next-action score: −2·blocked) */
    blocked: integer('blocked', { mode: 'boolean' }).notNull().default(false),
    sourceInboxId: text('source_inbox_id').references(() => inboxItems.id),
    sourceImportId: text('source_import_id'),
    completedAt: text('completed_at'),
  },
  (t) => [index('tasks_status_project_idx').on(t.status, t.projectId), index('tasks_goal_idx').on(t.goalId)],
);

// ---------------------------------------------------------------- plan
export const BLOCK_KINDS = ['fixed', 'flexible', 'break', 'meeting'] as const;
export const CALENDAR_SOURCES = ['local', 'google'] as const;

export const planRevisions = sqliteTable(
  'plan_revisions',
  {
    ...base(),
    /** local calendar date YYYY-MM-DD the revision applies to */
    date: text('date').notNull(),
    reason: text('reason'),
    actor: text('actor', { enum: ACTORS }).notNull(),
  },
  (t) => [index('plan_revisions_date_idx').on(t.date)],
);

export const planBlocks = sqliteTable(
  'plan_blocks',
  {
    ...base(),
    taskId: text('task_id').references(() => tasks.id),
    title: text('title').notNull(),
    projectId: text('project_id').references(() => projects.id),
    startAt: text('start_at').notNull(),
    endAt: text('end_at').notNull(),
    kind: text('kind', { enum: BLOCK_KINDS }).notNull().default('flexible'),
    protected: integer('protected', { mode: 'boolean' }).notNull().default(false),
    externalEventId: text('external_event_id'),
    /** Google calendar id the external event belongs to (event ids are only unique per calendar) */
    externalCalendarId: text('external_calendar_id'),
    /** local block marked for one-way publish to the "Founder OS" Google calendar */
    publishToGoogle: integer('publish_to_google', { mode: 'boolean' }).notNull().default(false),
    calendarSource: text('calendar_source', { enum: CALENDAR_SOURCES }).notNull().default('local'),
    revisionId: text('revision_id').references(() => planRevisions.id),
    /** id of the block row that replaced this one (versioned rows; originals stay) */
    supersededBy: text('superseded_by'),
    /** block reminder snoozed until (UTC ISO) — DECISIONS §17 */
    snoozedUntil: text('snoozed_until'),
    /** day template this block was filled from — DECISIONS §19 */
    templateId: text('template_id').references(() => dayTemplates.id),
  },
  (t) => [
    index('plan_blocks_start_idx').on(t.startAt),
    index('plan_blocks_external_idx').on(t.externalCalendarId, t.externalEventId),
    index('plan_blocks_superseded_idx').on(t.supersededBy),
  ],
);

// ---------------------------------------------------------------- tracking
export const SESSION_STATES = ['running', 'paused', 'stopped'] as const;
export const sessions = sqliteTable(
  'sessions',
  {
    ...base(),
    taskId: text('task_id').references(() => tasks.id),
    projectId: text('project_id').references(() => projects.id),
    startedAt: text('started_at').notNull(),
    endedAt: text('ended_at'),
    pausedMs: integer('paused_ms').notNull().default(0),
    state: text('state', { enum: SESSION_STATES }).notNull().default('running'),
    /** when the current pause began (null unless state = paused) */
    pausedAt: text('paused_at'),
    /** written every 60 s while running, for crash recovery (SPEC §5.3) */
    heartbeatAt: text('heartbeat_at'),
    /** start of the current running segment (last start/resume/checkpoint); the timer interval begins here */
    resumedAt: text('resumed_at'),
    /** what the session is about when it has no task (e.g. a plan block title) */
    label: text('label'),
  },
  (t) => [
    index('sessions_started_idx').on(t.startedAt),
    // invariant: only one running session at a time
    uniqueIndex('sessions_one_running_idx')
      .on(t.state)
      .where(sql`state = 'running' AND deleted_at IS NULL`),
  ],
);

export const ACTIVITY_SOURCES = ['timer', 'confirmed', 'suggested', 'unknown'] as const;
export const activityIntervals = sqliteTable(
  'activity_intervals',
  {
    ...base(),
    startAt: text('start_at').notNull(),
    endAt: text('end_at').notNull(),
    projectId: text('project_id').references(() => projects.id),
    taskId: text('task_id').references(() => tasks.id),
    label: text('label'),
    source: text('source', { enum: ACTIVITY_SOURCES }).notNull(),
    isWork: integer('is_work', { mode: 'boolean' }).notNull().default(true),
    checkinId: text('checkin_id').references(() => checkins.id),
    sessionId: text('session_id').references(() => sessions.id),
  },
  (t) => [
    index('activity_intervals_start_idx').on(t.startAt),
    index('activity_intervals_end_idx').on(t.endAt),
  ],
);

export const CHECKIN_STATUSES = ['pending', 'answered', 'missed', 'skipped'] as const;
/**
 * DECISIONS §17 answer options: on_plan (On planned task) · other (Something else) · break ·
 * not_working · done (Already done). confirm/correct/voice kept from SPEC §5.
 */
export const CHECKIN_RESPONSE_KINDS = [
  'confirm',
  'correct',
  'break',
  'voice',
  'on_plan',
  'other',
  'not_working',
  'done',
] as const;
export const checkins = sqliteTable(
  'checkins',
  {
    ...base(),
    dueAt: text('due_at').notNull(),
    periodStart: text('period_start').notNull(),
    periodEnd: text('period_end').notNull(),
    status: text('status', { enum: CHECKIN_STATUSES }).notNull().default('pending'),
    responseKind: text('response_kind', { enum: CHECKIN_RESPONSE_KINDS }),
    rawText: text('raw_text'),
    /** "What are you doing?" */
    doingText: text('doing_text'),
    /** "What next?" */
    nextIntent: text('next_intent'),
    /** optional one-line AI feedback (never blocks the answer) */
    aiFeedback: text('ai_feedback'),
    answeredAt: text('answered_at'),
    /** catch-up check-in created after sleep / crash / app closed (SPEC §5.3) */
    catchUp: integer('catch_up', { mode: 'boolean' }).notNull().default(false),
    /** free-text / voice answer stored raw, waiting for AI interpretation (agent C: interpret_checkin) */
    needsInterpretation: integer('needs_interpretation', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [
    index('checkins_status_due_idx').on(t.status, t.dueAt),
    // invariant: only one pending check-in at a time
    uniqueIndex('checkins_one_pending_idx')
      .on(t.status)
      .where(sql`status = 'pending' AND deleted_at IS NULL`),
  ],
);

// ---------------------------------------------------------------- day templates & weekly project map (DECISIONS §19)
export interface DayTemplateBlock {
  /** local HH:MM */
  start: string;
  end: string;
  title: string;
  projectId?: string | null;
  kind: (typeof BLOCK_KINDS)[number];
  /** true → filled with the day's focus project from project_map */
  focusProjectSlot?: boolean;
}

export const dayTemplates = sqliteTable(
  'day_templates',
  {
    ...base(),
    /** 0 = Sunday … 6 = Saturday */
    weekday: integer('weekday').notNull(),
    name: text('name').notNull(),
    blocks: text('blocks', { mode: 'json' }).$type<DayTemplateBlock[]>().notNull(),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
  },
  (t) => [index('day_templates_weekday_idx').on(t.weekday, t.active)],
);

export const projectMap = sqliteTable(
  'project_map',
  {
    ...base(),
    /** 0 = Sunday … 6 = Saturday */
    weekday: integer('weekday').notNull(),
    /** focus project of the day; null with a label for e.g. "Pending deliverables" */
    projectId: text('project_id').references(() => projects.id),
    label: text('label'),
  },
  (t) => [index('project_map_weekday_idx').on(t.weekday)],
);

// ---------------------------------------------------------------- trackers (DECISIONS §20)
/**
 * Job-search workspace (DECISIONS §28): the tracker row is the application record. `saved` / `preparing` /
 * `ready` come before submission; the original tracker stages follow.
 */
export const JOB_STAGES = [
  'saved',
  'preparing',
  'ready',
  'applied',
  'screen',
  'interview',
  'offer',
  'rejected',
  'withdrawn',
] as const;
/** none → in_progress (submission attempt running) → submitted (confirmed) | unknown (outcome not verified) */
export const SUBMISSION_STATES = ['none', 'in_progress', 'submitted', 'unknown'] as const;
export interface JobEvidence {
  kind: string;
  ref: string;
  note?: string | null;
  at?: string | null;
}
export const jobApplications = sqliteTable(
  'job_applications',
  {
    ...base(),
    company: text('company').notNull(),
    role: text('role').notNull(),
    link: text('link'),
    appliedAt: text('applied_at'),
    stage: text('stage', { enum: JOB_STAGES }).notNull().default('applied'),
    followUpAt: text('follow_up_at'),
    notes: text('notes'),
    /** leading indicator this row feeds (e.g. "Applications") */
    goalIndicatorId: text('goal_indicator_id').references(() => goalIndicators.id),
    /** follow-up task created from follow_up_at (DECISIONS §20) */
    followUpTaskId: text('follow_up_task_id').references(() => tasks.id),
    // job-search workspace (DECISIONS §28); opportunity row lives in tables/jobsearch.ts
    opportunityId: text('opportunity_id'),
    submissionStatus: text('submission_status', { enum: SUBMISSION_STATES }).notNull().default('none'),
    submittedAt: text('submitted_at'),
    lastEventAt: text('last_event_at'),
    lastEvent: text('last_event'),
    nextAction: text('next_action'),
    nextActionDueAt: text('next_action_due_at'),
    evidence: text('evidence', { mode: 'json' }).$type<JobEvidence[]>().notNull().default([]),
  },
  (t) => [
    index('job_applications_stage_idx').on(t.stage),
    index('job_applications_follow_up_idx').on(t.followUpAt),
    uniqueIndex('job_applications_opportunity_idx')
      .on(t.opportunityId)
      .where(sql`${t.opportunityId} IS NOT NULL AND ${t.deletedAt} IS NULL`),
    index('job_applications_next_action_idx').on(t.nextActionDueAt),
  ],
);

export const LEAD_KINDS = ['college', 'school', 'professional'] as const;
export const LEAD_STATUSES = ['new', 'contacted', 'interested', 'workshop', 'enrolled', 'lost'] as const;
export const leads = sqliteTable(
  'leads',
  {
    ...base(),
    name: text('name').notNull(),
    kind: text('kind', { enum: LEAD_KINDS }).notNull(),
    contact: text('contact'),
    need: text('need'),
    workshopInterest: integer('workshop_interest', { mode: 'boolean' }).notNull().default(false),
    followUpAt: text('follow_up_at'),
    status: text('status', { enum: LEAD_STATUSES }).notNull().default('new'),
    notes: text('notes'),
    /** follow-up task created from follow_up_at (DECISIONS §20) */
    followUpTaskId: text('follow_up_task_id').references(() => tasks.id),
  },
  (t) => [index('leads_status_idx').on(t.status), index('leads_follow_up_idx').on(t.followUpAt)],
);

// ---------------------------------------------------------------- inbox & AI extraction
export const INBOX_KINDS = ['text', 'audio', 'image', 'file'] as const;
/** `needs_key`: audio waiting for an OpenAI key (DECISIONS §3) */
export const INBOX_STATUSES = ['new', 'processing', 'ready', 'failed', 'done', 'needs_key'] as const;
export const CAPTURE_SOURCES = ['ui', 'hotkey', 'mcp', 'import', 'ai'] as const;
export const inboxItems = sqliteTable(
  'inbox_items',
  {
    ...base(),
    kind: text('kind', { enum: INBOX_KINDS }).notNull(),
    rawText: text('raw_text'),
    /** RELATIVE to <userData>/attachments, e.g. "2026/12/01J….m4a" */
    attachmentPath: text('attachment_path'),
    mime: text('mime'),
    sha256: text('sha256'),
    sizeBytes: integer('size_bytes'),
    originalName: text('original_name'),
    /** relative preview/thumbnail path (images, PDFs) */
    previewPath: text('preview_path'),
    durationMs: integer('duration_ms'),
    source: text('source', { enum: CAPTURE_SOURCES }).notNull().default('ui'),
    transcript: text('transcript'),
    status: text('status', { enum: INBOX_STATUSES }).notNull().default('new'),
    error: text('error'),
  },
  (t) => [index('inbox_items_status_idx').on(t.status, t.createdAt)],
);

export const EXTRACTION_TYPES = ['task', 'goal', 'event', 'update'] as const;
export const EXTRACTION_STATUSES = ['proposed', 'accepted', 'rejected'] as const;
export const extractions = sqliteTable(
  'extractions',
  {
    ...base(),
    inboxItemId: text('inbox_item_id')
      .notNull()
      .references(() => inboxItems.id),
    type: text('type', { enum: EXTRACTION_TYPES }).notNull(),
    payload: text('payload', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    status: text('status', { enum: EXTRACTION_STATUSES }).notNull().default('proposed'),
    createdEntityId: text('created_entity_id'),
    /** hash(type + normalized title + inbox_item_id) — dedupe */
    fingerprint: text('fingerprint').notNull(),
  },
  (t) => [
    uniqueIndex('extractions_fingerprint_idx').on(t.fingerprint),
    index('extractions_inbox_idx').on(t.inboxItemId),
  ],
);

// ---------------------------------------------------------------- preferences & reviews
export const PREFERENCE_SOURCES = ['user', 'ai_suggested'] as const;
export const preferences = sqliteTable(
  'preferences',
  {
    ...base(),
    key: text('key').notNull(),
    value: text('value', { mode: 'json' }).$type<unknown>(),
    source: text('source', { enum: PREFERENCE_SOURCES }).notNull().default('user'),
    accepted: integer('accepted', { mode: 'boolean' }).notNull().default(true),
  },
  (t) => [uniqueIndex('preferences_key_idx').on(t.key)],
);

export const REVIEW_PERIODS = ['day', 'week'] as const;
export const reviews = sqliteTable(
  'reviews',
  {
    ...base(),
    period: text('period', { enum: REVIEW_PERIODS }).notNull(),
    start: text('start').notNull(),
    end: text('end').notNull(),
    metrics: text('metrics', { mode: 'json' }).$type<Record<string, unknown>>(),
    aiText: text('ai_text'),
    evidenceRefs: text('evidence_refs', { mode: 'json' }).$type<string[]>(),
  },
  (t) => [index('reviews_period_start_idx').on(t.period, t.start)],
);

// ---------------------------------------------------------------- system
export const imports = sqliteTable(
  'imports',
  {
    ...base(),
    importId: text('import_id').notNull(),
    fileName: text('file_name'),
    appliedAt: text('applied_at').notNull(),
    summary: text('summary', { mode: 'json' }).$type<Record<string, unknown>>(),
  },
  (t) => [uniqueIndex('imports_import_id_idx').on(t.importId)],
);

export const changeLog = sqliteTable(
  'change_log',
  {
    ...base(),
    batchId: text('batch_id').notNull(),
    actor: text('actor', { enum: ACTORS }).notNull(),
    command: text('command').notNull(),
    /** SQL table name */
    entity: text('entity').notNull(),
    entityId: text('entity_id').notNull(),
    before: text('before', { mode: 'json' }).$type<Record<string, unknown> | null>(),
    after: text('after', { mode: 'json' }).$type<Record<string, unknown> | null>(),
    at: text('at').notNull(),
    /** batch id of the `undo` command that reverted this row's batch (null = not undone) */
    undoneBy: text('undone_by'),
  },
  (t) => [index('change_log_batch_idx').on(t.batchId), index('change_log_at_idx').on(t.at)],
);

export const AI_PROVIDERS = ['anthropic', 'openai'] as const;
/** 'auto' requests count toward the daily auto-request cap; 'manual' ones never do. */
export const AI_USAGE_MODES = ['auto', 'manual'] as const;
export const aiUsage = sqliteTable(
  'ai_usage',
  {
    ...base(),
    at: text('at').notNull(),
    purpose: text('purpose').notNull(),
    mode: text('mode', { enum: AI_USAGE_MODES }).notNull().default('manual'),
    /** provider request id, for support/debugging */
    requestId: text('request_id'),
    provider: text('provider', { enum: AI_PROVIDERS }),
    model: text('model').notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    cachedInputTokens: integer('cached_input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    /** transcription only */
    audioSeconds: real('audio_seconds'),
    /** null when the model price is unknown */
    estCostUsd: real('est_cost_usd'),
  },
  (t) => [index('ai_usage_at_idx').on(t.at, t.mode), index('ai_usage_request_idx').on(t.requestId, t.at)],
);

export const JOB_STATUSES = ['queued', 'running', 'done', 'failed'] as const;
export const jobs = sqliteTable(
  'jobs',
  {
    ...base(),
    type: text('type').notNull(),
    payload: text('payload', { mode: 'json' }).$type<unknown>(),
    status: text('status', { enum: JOB_STATUSES }).notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    runAfter: text('run_after').notNull(),
    lastError: text('last_error'),
  },
  (t) => [index('jobs_status_run_after_idx').on(t.status, t.runAfter)],
);

export const CALENDAR_LINK_ROLES = ['read', 'publish'] as const;
export const calendarLinks = sqliteTable(
  'calendar_links',
  {
    ...base(),
    provider: text('provider').notNull(),
    calendarId: text('calendar_id').notNull(),
    /** 'read' = import as protected meeting blocks; 'publish' = the one-way "Founder OS" target calendar */
    role: text('role', { enum: CALENDAR_LINK_ROLES }).notNull().default('read'),
    /** calendar display name */
    summary: text('summary'),
    /** synced time window (UTC ISO) */
    windowStart: text('window_start'),
    windowEnd: text('window_end'),
    selected: integer('selected', { mode: 'boolean' }).notNull().default(true),
    syncToken: text('sync_token'),
    lastSyncedAt: text('last_synced_at'),
  },
  (t) => [uniqueIndex('calendar_links_provider_calendar_idx').on(t.provider, t.calendarId)],
);

/**
 * Tables written through the command bus (undoable via change_log).
 * `change_log`, `jobs` and `ai_usage` are infrastructure tables written directly by their services.
 */
export const tables = {
  projects,
  goals,
  goal_progress: goalProgress,
  goal_indicators: goalIndicators,
  tasks,
  plan_revisions: planRevisions,
  plan_blocks: planBlocks,
  sessions,
  activity_intervals: activityIntervals,
  checkins,
  inbox_items: inboxItems,
  extractions,
  preferences,
  reviews,
  imports,
  change_log: changeLog,
  ai_usage: aiUsage,
  jobs,
  calendar_links: calendarLinks,
  day_templates: dayTemplates,
  project_map: projectMap,
  job_applications: jobApplications,
  leads,
} as const;

export type TableName = keyof typeof tables;

export type Project = typeof projects.$inferSelect;
export type Goal = typeof goals.$inferSelect;
export type GoalProgress = typeof goalProgress.$inferSelect;
export type GoalIndicator = typeof goalIndicators.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type PlanRevision = typeof planRevisions.$inferSelect;
export type PlanBlock = typeof planBlocks.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type ActivityInterval = typeof activityIntervals.$inferSelect;
export type Checkin = typeof checkins.$inferSelect;
export type InboxItem = typeof inboxItems.$inferSelect;
export type Extraction = typeof extractions.$inferSelect;
export type Preference = typeof preferences.$inferSelect;
export type Review = typeof reviews.$inferSelect;
export type Import = typeof imports.$inferSelect;
export type ChangeLogRow = typeof changeLog.$inferSelect;
export type AiUsage = typeof aiUsage.$inferSelect;
export type Job = typeof jobs.$inferSelect;
export type CalendarLink = typeof calendarLinks.$inferSelect;
export type DayTemplate = typeof dayTemplates.$inferSelect;
export type ProjectMapRow = typeof projectMap.$inferSelect;
export type JobApplication = typeof jobApplications.$inferSelect;
export type Lead = typeof leads.$inferSelect;
