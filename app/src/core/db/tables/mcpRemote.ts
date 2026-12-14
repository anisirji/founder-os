import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

/**
 * Remote MCP (DECISIONS §32) OAuth 2.1 state. Infrastructure tables written directly by the OAuth service
 * (like change_log / ai_usage), never through commands: tokens must not land in change_log or be resurrected by
 * undo. Only HMAC-SHA256 hashes of tokens and client secrets are stored (key: safeStorage secret
 * `mcp.oauth_key`), so a copied database or backup cannot be used to call the MCP.
 */
export const MCP_OAUTH_CLIENT_KINDS = ['dcr', 'cimd'] as const;
export const mcpOauthClients = sqliteTable(
  'mcp_oauth_clients',
  {
    /** the OAuth client_id (random for DCR, the metadata document URL for CIMD) */
    id: text('id').primaryKey(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    deletedAt: text('deleted_at'),
    kind: text('kind', { enum: MCP_OAUTH_CLIENT_KINDS }).notNull(),
    clientName: text('client_name').notNull(),
    clientUri: text('client_uri'),
    redirectUris: text('redirect_uris', { mode: 'json' }).$type<string[]>().notNull(),
    /** none | client_secret_post | client_secret_basic */
    authMethod: text('auth_method').notNull().default('none'),
    secretHash: text('secret_hash'),
    /** set when the owner approved this client at least once */
    approvedAt: text('approved_at'),
    lastUsedAt: text('last_used_at'),
    revokedAt: text('revoked_at'),
  },
  (t) => [index('mcp_oauth_clients_created_idx').on(t.createdAt)],
);

export const MCP_OAUTH_TOKEN_KINDS = ['access', 'refresh'] as const;
export const mcpOauthTokens = sqliteTable(
  'mcp_oauth_tokens',
  {
    id: text('id').primaryKey(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    deletedAt: text('deleted_at'),
    clientId: text('client_id').notNull(),
    kind: text('kind', { enum: MCP_OAUTH_TOKEN_KINDS }).notNull(),
    tokenHash: text('token_hash').notNull(),
    /** space-separated granted scopes */
    scope: text('scope').notNull(),
    /** RFC 8707 audience: the MCP resource URL the token was issued for */
    resource: text('resource').notNull(),
    /** one authorization = one family; refresh rotation stays in the family; reuse revokes the family */
    familyId: text('family_id').notNull(),
    expiresAt: text('expires_at').notNull(),
    /** refresh tokens: when it was rotated (a second use is a replay) */
    usedAt: text('used_at'),
    revokedAt: text('revoked_at'),
  },
  (t) => [
    uniqueIndex('mcp_oauth_tokens_hash_idx').on(t.tokenHash),
    index('mcp_oauth_tokens_client_idx').on(t.clientId),
    index('mcp_oauth_tokens_family_idx').on(t.familyId),
  ],
);

/** Audit log of every remote MCP request (tool calls link to change_log through batch_id). */
export const mcpRemoteAudit = sqliteTable(
  'mcp_remote_audit',
  {
    id: text('id').primaryKey(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    deletedAt: text('deleted_at'),
    at: text('at').notNull(),
    clientId: text('client_id'),
    clientName: text('client_name'),
    /** oauth endpoint or JSON-RPC method, e.g. "tools/call", "token", "authorize" */
    event: text('event').notNull(),
    tool: text('tool'),
    ok: integer('ok', { mode: 'boolean' }).notNull(),
    detail: text('detail'),
    /** change_log batch of a tool call (undo / history) */
    batchId: text('batch_id'),
    ip: text('ip'),
  },
  (t) => [index('mcp_remote_audit_at_idx').on(t.at)],
);

export type McpOauthClient = typeof mcpOauthClients.$inferSelect;
export type McpOauthToken = typeof mcpOauthTokens.$inferSelect;
export type McpRemoteAuditRow = typeof mcpRemoteAudit.$inferSelect;
