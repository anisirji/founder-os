-- DECISIONS §23: pending approvals for MCP changes touching more than 3 entities (or apply_schedule).
CREATE TABLE `mcp_approvals` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`command` text NOT NULL,
	`input` text NOT NULL,
	`summary` text NOT NULL,
	`entity_count` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`decided_at` text,
	`result` text,
	`error` text,
	`batch_id` text
);
--> statement-breakpoint
CREATE INDEX `mcp_approvals_status_idx` ON `mcp_approvals` (`status`,`created_at`);
