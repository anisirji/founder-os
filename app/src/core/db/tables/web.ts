import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

/**
 * Web version sign-in state (DECISIONS §35). Infrastructure tables written directly by the web auth service
 * (like the remote MCP OAuth tables), never through commands: credentials and sessions must not land in
 * change_log or come back through undo. Session ids are stored as SHA-256 hashes only.
 */
export const webPasskeys = sqliteTable(
  'web_passkeys',
  {
    id: text('id').primaryKey(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    deletedAt: text('deleted_at'),
    /** WebAuthn credential id (base64url) */
    credentialId: text('credential_id').notNull(),
    /** COSE public key (base64url) */
    publicKey: text('public_key').notNull(),
    counter: integer('counter').notNull().default(0),
    transports: text('transports', { mode: 'json' }).$type<string[]>(),
    /** relying party the credential is bound to (os.example.com, or localhost for the local listener) */
    rpId: text('rp_id').notNull(),
    deviceName: text('device_name').notNull(),
    backedUp: integer('backed_up', { mode: 'boolean' }).notNull().default(false),
    /** how the passkey was allowed: desktop pairing code or an existing passkey session */
    addedVia: text('added_via').notNull(),
    lastUsedAt: text('last_used_at'),
    revokedAt: text('revoked_at'),
    /** remembered browsers only: scrypt hash of the browser's password (null for passkeys) */
    passwordHash: text('password_hash'),
    /** remembered browsers only: wrong passwords in a row (the browser is revoked at the limit) */
    failedAttempts: integer('failed_attempts').notNull().default(0),
  },
  (t) => [uniqueIndex('web_passkeys_credential_idx').on(t.credentialId)],
);

export const webSessions = sqliteTable(
  'web_sessions',
  {
    id: text('id').primaryKey(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    deletedAt: text('deleted_at'),
    /** SHA-256 (hex) of the cookie value; the value itself is never stored */
    tokenHash: text('token_hash').notNull(),
    passkeyId: text('passkey_id').notNull(),
    rpId: text('rp_id').notNull(),
    userAgent: text('user_agent'),
    ip: text('ip'),
    /** Cloudflare Access identity seen at sign-in (when Access is configured) */
    accessEmail: text('access_email'),
    lastSeenAt: text('last_seen_at').notNull(),
    /** rolling: last_seen_at + 12 h, capped at created_at + 30 d */
    expiresAt: text('expires_at').notNull(),
    revokedAt: text('revoked_at'),
  },
  (t) => [
    uniqueIndex('web_sessions_token_idx').on(t.tokenHash),
    index('web_sessions_passkey_idx').on(t.passkeyId),
  ],
);

/** Web sign-ins, pairing, denied requests and every mutating command run from a browser. */
export const webAudit = sqliteTable(
  'web_audit',
  {
    id: text('id').primaryKey(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    deletedAt: text('deleted_at'),
    at: text('at').notNull(),
    /** login | logout | register | pair_code | pair_failed | command | denied | access_denied | rate_limited … */
    event: text('event').notNull(),
    ok: integer('ok', { mode: 'boolean' }).notNull(),
    command: text('command'),
    detail: text('detail'),
    /** change_log batch of a command (undo / history) */
    batchId: text('batch_id'),
    sessionId: text('session_id'),
    passkeyId: text('passkey_id'),
    ip: text('ip'),
    email: text('email'),
  },
  (t) => [index('web_audit_at_idx').on(t.at)],
);

export type WebPasskeyRow = typeof webPasskeys.$inferSelect;
export type WebSessionRow = typeof webSessions.$inferSelect;
export type WebAuditRow = typeof webAudit.$inferSelect;
