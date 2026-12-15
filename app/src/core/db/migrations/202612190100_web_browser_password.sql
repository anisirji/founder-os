-- Remembered browsers (no passkey) unlock with a short password: scrypt hash + wrong-attempt counter.
ALTER TABLE `web_passkeys` ADD `password_hash` text;
--> statement-breakpoint
ALTER TABLE `web_passkeys` ADD `failed_attempts` integer DEFAULT 0 NOT NULL;
