-- DECISIONS §32: remote MCP (Cloudflare tunnel) OAuth 2.1 clients, hashed tokens and the remote-call audit log.
CREATE TABLE `mcp_oauth_clients` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`kind` text NOT NULL,
	`client_name` text NOT NULL,
	`client_uri` text,
	`redirect_uris` text NOT NULL,
	`auth_method` text DEFAULT 'none' NOT NULL,
	`secret_hash` text,
	`approved_at` text,
	`last_used_at` text,
	`revoked_at` text
);
--> statement-breakpoint
CREATE INDEX `mcp_oauth_clients_created_idx` ON `mcp_oauth_clients` (`created_at`);
--> statement-breakpoint
CREATE TABLE `mcp_oauth_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`client_id` text NOT NULL,
	`kind` text NOT NULL,
	`token_hash` text NOT NULL,
	`scope` text NOT NULL,
	`resource` text NOT NULL,
	`family_id` text NOT NULL,
	`expires_at` text NOT NULL,
	`used_at` text,
	`revoked_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_oauth_tokens_hash_idx` ON `mcp_oauth_tokens` (`token_hash`);
--> statement-breakpoint
CREATE INDEX `mcp_oauth_tokens_client_idx` ON `mcp_oauth_tokens` (`client_id`);
--> statement-breakpoint
CREATE INDEX `mcp_oauth_tokens_family_idx` ON `mcp_oauth_tokens` (`family_id`);
--> statement-breakpoint
CREATE TABLE `mcp_remote_audit` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`at` text NOT NULL,
	`client_id` text,
	`client_name` text,
	`event` text NOT NULL,
	`tool` text,
	`ok` integer NOT NULL,
	`detail` text,
	`batch_id` text,
	`ip` text
);
--> statement-breakpoint
CREATE INDEX `mcp_remote_audit_at_idx` ON `mcp_remote_audit` (`at`);
