-- Job-search workspace (docs/JOB-SEARCH-WORKSPACE.md, DECISIONS §27–32): the Goals job tracker row becomes the
-- application record (new columns), plus profile, policy, opportunities, documents, submissions, answer bank,
-- conversations, connections, activity, claims, Needs You and setup steps.
ALTER TABLE `job_applications` ADD COLUMN `opportunity_id` text;
--> statement-breakpoint
ALTER TABLE `job_applications` ADD COLUMN `submission_status` text DEFAULT 'none' NOT NULL;
--> statement-breakpoint
ALTER TABLE `job_applications` ADD COLUMN `submitted_at` text;
--> statement-breakpoint
ALTER TABLE `job_applications` ADD COLUMN `last_event_at` text;
--> statement-breakpoint
ALTER TABLE `job_applications` ADD COLUMN `last_event` text;
--> statement-breakpoint
ALTER TABLE `job_applications` ADD COLUMN `next_action` text;
--> statement-breakpoint
ALTER TABLE `job_applications` ADD COLUMN `next_action_due_at` text;
--> statement-breakpoint
ALTER TABLE `job_applications` ADD COLUMN `evidence` text DEFAULT '[]' NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX `job_applications_opportunity_idx` ON `job_applications` (`opportunity_id`) WHERE "job_applications"."opportunity_id" IS NOT NULL AND "job_applications"."deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX `job_applications_next_action_idx` ON `job_applications` (`next_action_due_at`);
--> statement-breakpoint
CREATE TABLE `job_activity` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`kind` text DEFAULT 'action' NOT NULL,
	`agent_id` text,
	`actor` text NOT NULL,
	`action` text NOT NULL,
	`outcome` text DEFAULT 'info' NOT NULL,
	`summary` text NOT NULL,
	`application_id` text,
	`opportunity_id` text,
	`evidence` text DEFAULT '[]' NOT NULL,
	`resume_point` text,
	`resolved_at` text,
	`resolution` text,
	FOREIGN KEY (`application_id`) REFERENCES `job_applications`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`opportunity_id`) REFERENCES `job_opportunities`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `job_activity_created_idx` ON `job_activity` (`created_at`);
--> statement-breakpoint
CREATE INDEX `job_activity_application_idx` ON `job_activity` (`application_id`,`created_at`);
--> statement-breakpoint
CREATE TABLE `job_answers` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`question` text NOT NULL,
	`question_key` text NOT NULL,
	`answer` text NOT NULL,
	`category` text DEFAULT 'other' NOT NULL,
	`source` text NOT NULL,
	`last_confirmed_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `job_answers_key_idx` ON `job_answers` (`question_key`) WHERE "job_answers"."deleted_at" IS NULL;
--> statement-breakpoint
CREATE TABLE `job_claims` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`resource` text NOT NULL,
	`agent_id` text NOT NULL,
	`purpose` text,
	`claimed_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`released_at` text,
	`release_reason` text,
	`note` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `job_claims_active_idx` ON `job_claims` (`resource`) WHERE "job_claims"."released_at" IS NULL AND "job_claims"."deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX `job_claims_agent_idx` ON `job_claims` (`agent_id`);
--> statement-breakpoint
CREATE TABLE `job_connections` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`platform` text NOT NULL,
	`account` text NOT NULL,
	`execution_env` text NOT NULL,
	`status` text DEFAULT 'unknown' NOT NULL,
	`last_check_at` text,
	`last_ok_at` text,
	`needs_refresh` integer DEFAULT false NOT NULL,
	`next_login_step` text,
	`secret_ref` text,
	`notes` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `job_connections_account_idx` ON `job_connections` (`platform`,`account`,`execution_env`) WHERE "job_connections"."deleted_at" IS NULL;
--> statement-breakpoint
CREATE TABLE `job_conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`source_system` text NOT NULL,
	`thread_id` text,
	`subject` text,
	`participants` text DEFAULT '[]' NOT NULL,
	`application_id` text,
	`opportunity_id` text,
	`status` text DEFAULT 'unresolved' NOT NULL,
	`candidate_application_ids` text DEFAULT '[]' NOT NULL,
	`summary` text,
	`awaiting` text DEFAULT 'none' NOT NULL,
	`reply_due_at` text,
	`last_message_at` text,
	FOREIGN KEY (`application_id`) REFERENCES `job_applications`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`opportunity_id`) REFERENCES `job_opportunities`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `job_conversations_thread_idx` ON `job_conversations` (`source_system`,`thread_id`) WHERE "job_conversations"."thread_id" IS NOT NULL AND "job_conversations"."deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX `job_conversations_application_idx` ON `job_conversations` (`application_id`);
--> statement-breakpoint
CREATE INDEX `job_conversations_status_idx` ON `job_conversations` (`status`);
--> statement-breakpoint
CREATE TABLE `job_description_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`opportunity_id` text NOT NULL,
	`content` text NOT NULL,
	`content_hash` text NOT NULL,
	`source_url` text,
	`captured_at` text NOT NULL,
	FOREIGN KEY (`opportunity_id`) REFERENCES `job_opportunities`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `job_description_snapshots_opp_idx` ON `job_description_snapshots` (`opportunity_id`,`captured_at`);
--> statement-breakpoint
CREATE TABLE `job_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`lineage_id` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`previous_id` text,
	`format` text DEFAULT 'markdown' NOT NULL,
	`markdown` text,
	`file_path` text,
	`file_name` text,
	`rendered_pdf_path` text,
	`rendered_at` text,
	`application_id` text,
	`opportunity_id` text,
	`profile_version` integer,
	`jd_snapshot_id` text,
	`locked_at` text,
	`locked_by_submission_id` text,
	FOREIGN KEY (`application_id`) REFERENCES `job_applications`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`opportunity_id`) REFERENCES `job_opportunities`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`jd_snapshot_id`) REFERENCES `job_description_snapshots`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `job_documents_lineage_version_idx` ON `job_documents` (`lineage_id`,`version`);
--> statement-breakpoint
CREATE INDEX `job_documents_application_idx` ON `job_documents` (`application_id`);
--> statement-breakpoint
CREATE TABLE `job_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`conversation_id` text NOT NULL,
	`source_system` text NOT NULL,
	`message_id` text,
	`direction` text NOT NULL,
	`status` text DEFAULT 'received' NOT NULL,
	`category` text,
	`sent_at` text,
	`from_address` text,
	`to_addresses` text DEFAULT '[]' NOT NULL,
	`subject` text,
	`summary` text NOT NULL,
	`excerpt` text,
	`source_url` text,
	`questions` text DEFAULT '[]' NOT NULL,
	`promises` text DEFAULT '[]' NOT NULL,
	`deadlines` text DEFAULT '[]' NOT NULL,
	`agent_id` text,
	FOREIGN KEY (`conversation_id`) REFERENCES `job_conversations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `job_messages_source_idx` ON `job_messages` (`source_system`,`message_id`) WHERE "job_messages"."message_id" IS NOT NULL AND "job_messages"."deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX `job_messages_conversation_idx` ON `job_messages` (`conversation_id`,`sent_at`);
--> statement-breakpoint
CREATE TABLE `job_needs_you` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`detail` text,
	`application_id` text,
	`connection_id` text,
	`resume_point` text,
	`status` text DEFAULT 'open' NOT NULL,
	`resolved_at` text,
	`resolution` text,
	`created_by` text,
	FOREIGN KEY (`application_id`) REFERENCES `job_applications`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`connection_id`) REFERENCES `job_connections`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `job_needs_you_status_idx` ON `job_needs_you` (`status`,`created_at`);
--> statement-breakpoint
CREATE TABLE `job_opportunities` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`company` text NOT NULL,
	`role` text NOT NULL,
	`links` text DEFAULT '[]' NOT NULL,
	`employer_job_id` text,
	`employer_job_key` text,
	`canonical_url` text,
	`location` text,
	`remote_mode` text DEFAULT 'unknown' NOT NULL,
	`location_eligibility` text DEFAULT 'unknown' NOT NULL,
	`eligibility_note` text,
	`compensation` text,
	`employment_type` text,
	`seniority` text,
	`role_family` text,
	`fit_notes` text,
	`status` text DEFAULT 'new' NOT NULL,
	`current_snapshot_id` text,
	`found_by` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `job_opportunities_canonical_idx` ON `job_opportunities` (`canonical_url`) WHERE "job_opportunities"."canonical_url" IS NOT NULL AND "job_opportunities"."deleted_at" IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX `job_opportunities_employer_job_idx` ON `job_opportunities` (`employer_job_key`) WHERE "job_opportunities"."employer_job_key" IS NOT NULL AND "job_opportunities"."deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX `job_opportunities_status_idx` ON `job_opportunities` (`status`,`created_at`);
--> statement-breakpoint
CREATE TABLE `job_policy_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`version` integer NOT NULL,
	`preferences` text NOT NULL,
	`permissions` text NOT NULL,
	`change_summary` text NOT NULL,
	`actor` text NOT NULL,
	`approval_id` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `job_policy_versions_version_idx` ON `job_policy_versions` (`version`);
--> statement-breakpoint
CREATE TABLE `job_profile_questions` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`question` text NOT NULL,
	`question_key` text NOT NULL,
	`field` text,
	`context` text,
	`application_id` text,
	`status` text DEFAULT 'open' NOT NULL,
	`answer` text,
	`answered_at` text,
	`answer_id` text,
	`asked_by` text,
	FOREIGN KEY (`application_id`) REFERENCES `job_applications`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `job_profile_questions_status_idx` ON `job_profile_questions` (`status`,`created_at`);
--> statement-breakpoint
CREATE TABLE `job_profile_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`version` integer NOT NULL,
	`facts` text NOT NULL,
	`change_summary` text NOT NULL,
	`actor` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `job_profile_versions_version_idx` ON `job_profile_versions` (`version`);
--> statement-breakpoint
CREATE TABLE `job_setup_steps` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`key` text NOT NULL,
	`title` text NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`category` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`done_at` text,
	`copy` integer DEFAULT false NOT NULL,
	`lang` text,
	`source` text DEFAULT 'user' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `job_setup_steps_key_idx` ON `job_setup_steps` (`key`) WHERE "job_setup_steps"."deleted_at" IS NULL;
--> statement-breakpoint
CREATE TABLE `job_submissions` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`application_id` text NOT NULL,
	`attempt` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'prepared' NOT NULL,
	`jd_snapshot_id` text,
	`profile_version` integer,
	`resume_document_id` text,
	`cover_letter_document_id` text,
	`answers` text DEFAULT '[]' NOT NULL,
	`agent_id` text,
	`attempted_at` text,
	`completed_at` text,
	`confirmation` text,
	`evidence` text DEFAULT '[]' NOT NULL,
	`note` text,
	FOREIGN KEY (`application_id`) REFERENCES `job_applications`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`jd_snapshot_id`) REFERENCES `job_description_snapshots`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`resume_document_id`) REFERENCES `job_documents`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cover_letter_document_id`) REFERENCES `job_documents`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `job_submissions_application_idx` ON `job_submissions` (`application_id`,`attempt`);
