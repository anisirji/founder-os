-- Tracking domain (sessions, check-ins, scheduler). Additive only.
ALTER TABLE `sessions` ADD COLUMN `resumed_at` text;--> statement-breakpoint
ALTER TABLE `sessions` ADD COLUMN `label` text;--> statement-breakpoint
ALTER TABLE `checkins` ADD COLUMN `catch_up` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `checkins` ADD COLUMN `needs_interpretation` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE TABLE `tracking_state` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`value` text
);
