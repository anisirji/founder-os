-- 202612141000_core_init: complete Stage 1 schema (SPEC §3 + DECISIONS §16–20). Drafted with drizzle-kit from src/core/db/schema.ts.
CREATE TABLE `activity_intervals` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`start_at` text NOT NULL,
	`end_at` text NOT NULL,
	`project_id` text,
	`task_id` text,
	`label` text,
	`source` text NOT NULL,
	`is_work` integer DEFAULT true NOT NULL,
	`checkin_id` text,
	`session_id` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`checkin_id`) REFERENCES `checkins`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `activity_intervals_start_idx` ON `activity_intervals` (`start_at`);--> statement-breakpoint
CREATE INDEX `activity_intervals_end_idx` ON `activity_intervals` (`end_at`);--> statement-breakpoint
CREATE TABLE `ai_usage` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`at` text NOT NULL,
	`purpose` text NOT NULL,
	`mode` text DEFAULT 'manual' NOT NULL,
	`request_id` text,
	`provider` text,
	`model` text NOT NULL,
	`input_tokens` integer DEFAULT 0 NOT NULL,
	`cached_input_tokens` integer DEFAULT 0 NOT NULL,
	`output_tokens` integer DEFAULT 0 NOT NULL,
	`audio_seconds` real,
	`est_cost_usd` real
);
--> statement-breakpoint
CREATE INDEX `ai_usage_at_idx` ON `ai_usage` (`at`,`mode`);--> statement-breakpoint
CREATE INDEX `ai_usage_request_idx` ON `ai_usage` (`request_id`,`at`);--> statement-breakpoint
CREATE TABLE `calendar_links` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`provider` text NOT NULL,
	`calendar_id` text NOT NULL,
	`role` text DEFAULT 'read' NOT NULL,
	`summary` text,
	`window_start` text,
	`window_end` text,
	`selected` integer DEFAULT true NOT NULL,
	`sync_token` text,
	`last_synced_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `calendar_links_provider_calendar_idx` ON `calendar_links` (`provider`,`calendar_id`);--> statement-breakpoint
CREATE TABLE `change_log` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`batch_id` text NOT NULL,
	`actor` text NOT NULL,
	`command` text NOT NULL,
	`entity` text NOT NULL,
	`entity_id` text NOT NULL,
	`before` text,
	`after` text,
	`at` text NOT NULL,
	`undone_by` text
);
--> statement-breakpoint
CREATE INDEX `change_log_batch_idx` ON `change_log` (`batch_id`);--> statement-breakpoint
CREATE INDEX `change_log_at_idx` ON `change_log` (`at`);--> statement-breakpoint
CREATE TABLE `checkins` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`due_at` text NOT NULL,
	`period_start` text NOT NULL,
	`period_end` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`response_kind` text,
	`raw_text` text,
	`doing_text` text,
	`next_intent` text,
	`ai_feedback` text,
	`answered_at` text
);
--> statement-breakpoint
CREATE INDEX `checkins_status_due_idx` ON `checkins` (`status`,`due_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `checkins_one_pending_idx` ON `checkins` (`status`) WHERE status = 'pending' AND deleted_at IS NULL;--> statement-breakpoint
CREATE TABLE `day_templates` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`weekday` integer NOT NULL,
	`name` text NOT NULL,
	`blocks` text NOT NULL,
	`active` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE INDEX `day_templates_weekday_idx` ON `day_templates` (`weekday`,`active`);--> statement-breakpoint
CREATE TABLE `extractions` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`inbox_item_id` text NOT NULL,
	`type` text NOT NULL,
	`payload` text NOT NULL,
	`status` text DEFAULT 'proposed' NOT NULL,
	`created_entity_id` text,
	`fingerprint` text NOT NULL,
	FOREIGN KEY (`inbox_item_id`) REFERENCES `inbox_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `extractions_fingerprint_idx` ON `extractions` (`fingerprint`);--> statement-breakpoint
CREATE INDEX `extractions_inbox_idx` ON `extractions` (`inbox_item_id`);--> statement-breakpoint
CREATE TABLE `goal_indicators` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`goal_id` text NOT NULL,
	`name` text NOT NULL,
	`weekly_target` real,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `goal_indicators_goal_idx` ON `goal_indicators` (`goal_id`);--> statement-breakpoint
CREATE TABLE `goal_progress` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`goal_id` text NOT NULL,
	`date` text NOT NULL,
	`value_delta` real DEFAULT 0 NOT NULL,
	`note` text,
	`evidence_ref` text,
	`indicator_id` text,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`indicator_id`) REFERENCES `goal_indicators`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `goal_progress_goal_idx` ON `goal_progress` (`goal_id`,`date`);--> statement-breakpoint
CREATE INDEX `goal_progress_indicator_idx` ON `goal_progress` (`indicator_id`);--> statement-breakpoint
CREATE TABLE `goals` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`title` text NOT NULL,
	`project_id` text,
	`outcome_definition` text,
	`kind` text DEFAULT 'binary' NOT NULL,
	`target_value` real,
	`current_value` real DEFAULT 0 NOT NULL,
	`unit` text,
	`deadline` text,
	`weekly_commit_minutes` integer,
	`status` text DEFAULT 'active' NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `goals_project_idx` ON `goals` (`project_id`);--> statement-breakpoint
CREATE INDEX `goals_status_idx` ON `goals` (`status`);--> statement-breakpoint
CREATE TABLE `imports` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`import_id` text NOT NULL,
	`file_name` text,
	`applied_at` text NOT NULL,
	`summary` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `imports_import_id_idx` ON `imports` (`import_id`);--> statement-breakpoint
CREATE TABLE `inbox_items` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`kind` text NOT NULL,
	`raw_text` text,
	`attachment_path` text,
	`mime` text,
	`sha256` text,
	`size_bytes` integer,
	`original_name` text,
	`preview_path` text,
	`duration_ms` integer,
	`source` text DEFAULT 'ui' NOT NULL,
	`transcript` text,
	`status` text DEFAULT 'new' NOT NULL,
	`error` text
);
--> statement-breakpoint
CREATE INDEX `inbox_items_status_idx` ON `inbox_items` (`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `job_applications` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`company` text NOT NULL,
	`role` text NOT NULL,
	`link` text,
	`applied_at` text,
	`stage` text DEFAULT 'applied' NOT NULL,
	`follow_up_at` text,
	`notes` text,
	`goal_indicator_id` text,
	FOREIGN KEY (`goal_indicator_id`) REFERENCES `goal_indicators`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `job_applications_stage_idx` ON `job_applications` (`stage`);--> statement-breakpoint
CREATE INDEX `job_applications_follow_up_idx` ON `job_applications` (`follow_up_at`);--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`type` text NOT NULL,
	`payload` text,
	`status` text DEFAULT 'queued' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`run_after` text NOT NULL,
	`last_error` text
);
--> statement-breakpoint
CREATE INDEX `jobs_status_run_after_idx` ON `jobs` (`status`,`run_after`);--> statement-breakpoint
CREATE TABLE `leads` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`contact` text,
	`need` text,
	`workshop_interest` integer DEFAULT false NOT NULL,
	`follow_up_at` text,
	`status` text DEFAULT 'new' NOT NULL,
	`notes` text
);
--> statement-breakpoint
CREATE INDEX `leads_status_idx` ON `leads` (`status`);--> statement-breakpoint
CREATE INDEX `leads_follow_up_idx` ON `leads` (`follow_up_at`);--> statement-breakpoint
CREATE TABLE `plan_blocks` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`task_id` text,
	`title` text NOT NULL,
	`project_id` text,
	`start_at` text NOT NULL,
	`end_at` text NOT NULL,
	`kind` text DEFAULT 'flexible' NOT NULL,
	`protected` integer DEFAULT false NOT NULL,
	`external_event_id` text,
	`external_calendar_id` text,
	`publish_to_google` integer DEFAULT false NOT NULL,
	`calendar_source` text DEFAULT 'local' NOT NULL,
	`revision_id` text,
	`superseded_by` text,
	`snoozed_until` text,
	`template_id` text,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`revision_id`) REFERENCES `plan_revisions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`template_id`) REFERENCES `day_templates`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `plan_blocks_start_idx` ON `plan_blocks` (`start_at`);--> statement-breakpoint
CREATE INDEX `plan_blocks_external_idx` ON `plan_blocks` (`external_calendar_id`,`external_event_id`);--> statement-breakpoint
CREATE TABLE `plan_revisions` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`date` text NOT NULL,
	`reason` text,
	`actor` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `plan_revisions_date_idx` ON `plan_revisions` (`date`);--> statement-breakpoint
CREATE TABLE `preferences` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`key` text NOT NULL,
	`value` text,
	`source` text DEFAULT 'user' NOT NULL,
	`accepted` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `preferences_key_idx` ON `preferences` (`key`);--> statement-breakpoint
CREATE TABLE `project_map` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`weekday` integer NOT NULL,
	`project_id` text,
	`label` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `project_map_weekday_idx` ON `project_map` (`weekday`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	`color` text NOT NULL,
	`area` text NOT NULL,
	`archived` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'active' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`period` text NOT NULL,
	`start` text NOT NULL,
	`end` text NOT NULL,
	`metrics` text,
	`ai_text` text,
	`evidence_refs` text
);
--> statement-breakpoint
CREATE INDEX `reviews_period_start_idx` ON `reviews` (`period`,`start`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`task_id` text,
	`project_id` text,
	`started_at` text NOT NULL,
	`ended_at` text,
	`paused_ms` integer DEFAULT 0 NOT NULL,
	`state` text DEFAULT 'running' NOT NULL,
	`paused_at` text,
	`heartbeat_at` text,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `sessions_started_idx` ON `sessions` (`started_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_one_running_idx` ON `sessions` (`state`) WHERE state = 'running' AND deleted_at IS NULL;--> statement-breakpoint
CREATE TABLE `tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`title` text NOT NULL,
	`next_action` text,
	`done_when` text,
	`project_id` text,
	`goal_id` text,
	`estimate_min` integer,
	`priority` integer DEFAULT 3 NOT NULL,
	`due_at` text,
	`status` text DEFAULT 'todo' NOT NULL,
	`blocked` integer DEFAULT false NOT NULL,
	`source_inbox_id` text,
	`source_import_id` text,
	`completed_at` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_inbox_id`) REFERENCES `inbox_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `tasks_status_project_idx` ON `tasks` (`status`,`project_id`);--> statement-breakpoint
CREATE INDEX `tasks_goal_idx` ON `tasks` (`goal_id`);
--> statement-breakpoint
-- Full-text search over transcripts, notes, reviews, task text (not modelled in Drizzle; see fts.ts)
CREATE VIRTUAL TABLE `fts_docs` USING fts5(ref_type UNINDEXED, ref_id UNINDEXED, body, tokenize = 'porter unicode61');
