-- DECISIONS §36: per-device MCP access tokens (fos_…) for the remote listener. Only HMAC hashes are stored.
CREATE TABLE `mcp_access_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	`display_prefix` text NOT NULL,
	`token_hash` text NOT NULL,
	`groups` text NOT NULL,
	`expires_at` text,
	`client_note` text,
	`last_used_at` text,
	`last_used_ip` text,
	`revoked_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_access_tokens_hash_idx` ON `mcp_access_tokens` (`token_hash`);
--> statement-breakpoint
CREATE INDEX `mcp_access_tokens_created_idx` ON `mcp_access_tokens` (`created_at`);
