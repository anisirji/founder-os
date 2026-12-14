import { index, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

/**
 * Per-device MCP access tokens (DECISIONS §36): long-lived bearer tokens (`fos_…`) for headless clients such as
 * Codex on another machine or in Codex cloud (`bearer_token_env_var`). Accepted only on the REMOTE listener's
 * `/mcp` path. Infrastructure table written directly by `AccessTokenService` (not change-logged, not undoable):
 * only an HMAC-SHA256 hash of the token is stored (same key as the OAuth tokens, secret `mcp.oauth_key`).
 */
export const mcpAccessTokens = sqliteTable(
  'mcp_access_tokens',
  {
    id: text('id').primaryKey(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    deletedAt: text('deleted_at'),
    /** owner's label, e.g. "Work laptop Codex" */
    name: text('name').notNull(),
    /** first characters of the token (e.g. `fos_AbC1`), shown in lists so the owner can tell tokens apart */
    displayPrefix: text('display_prefix').notNull(),
    tokenHash: text('token_hash').notNull(),
    /** tool groups this token may use (∩ the groups enabled for remote) */
    groups: text('groups', { mode: 'json' }).$type<string[]>().notNull(),
    /** null = never expires */
    expiresAt: text('expires_at'),
    /** optional free-text note: which client / machine this token is for */
    clientNote: text('client_note'),
    lastUsedAt: text('last_used_at'),
    lastUsedIp: text('last_used_ip'),
    revokedAt: text('revoked_at'),
  },
  (t) => [
    uniqueIndex('mcp_access_tokens_hash_idx').on(t.tokenHash),
    index('mcp_access_tokens_created_idx').on(t.createdAt),
  ],
);

export type McpAccessToken = typeof mcpAccessTokens.$inferSelect;
