-- DECISIONS §34–35: web version sign-in (passkeys, hashed sessions) and the web audit log.
CREATE TABLE `web_passkeys` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`credential_id` text NOT NULL,
	`public_key` text NOT NULL,
	`counter` integer DEFAULT 0 NOT NULL,
	`transports` text,
	`rp_id` text NOT NULL,
	`device_name` text NOT NULL,
	`backed_up` integer DEFAULT false NOT NULL,
	`added_via` text NOT NULL,
	`last_used_at` text,
	`revoked_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `web_passkeys_credential_idx` ON `web_passkeys` (`credential_id`);
--> statement-breakpoint
CREATE TABLE `web_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`token_hash` text NOT NULL,
	`passkey_id` text NOT NULL,
	`rp_id` text NOT NULL,
	`user_agent` text,
	`ip` text,
	`access_email` text,
	`last_seen_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`revoked_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `web_sessions_token_idx` ON `web_sessions` (`token_hash`);
--> statement-breakpoint
CREATE INDEX `web_sessions_passkey_idx` ON `web_sessions` (`passkey_id`);
--> statement-breakpoint
CREATE TABLE `web_audit` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`at` text NOT NULL,
	`event` text NOT NULL,
	`ok` integer NOT NULL,
	`command` text,
	`detail` text,
	`batch_id` text,
	`session_id` text,
	`passkey_id` text,
	`ip` text,
	`email` text
);
--> statement-breakpoint
CREATE INDEX `web_audit_at_idx` ON `web_audit` (`at`);
