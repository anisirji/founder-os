-- DECISIONS §20: tracker rows remember the follow-up task created from follow_up_at.
ALTER TABLE `job_applications` ADD COLUMN `follow_up_task_id` text REFERENCES `tasks`(`id`);
--> statement-breakpoint
ALTER TABLE `leads` ADD COLUMN `follow_up_task_id` text REFERENCES `tasks`(`id`);
