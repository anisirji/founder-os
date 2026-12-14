/**
 * Per-device MCP access tokens (DECISIONS §36). For headless clients that cannot do an interactive OAuth sign-in:
 * Codex on another machine or in Codex cloud sends `Authorization: Bearer fos_…` (config.toml
 * `bearer_token_env_var`). Rules:
 *
 * - Format `fos_` + base64url(32 random bytes). The token is returned ONCE by `create`; only an HMAC-SHA256 hash is
 *   stored (key = the remote OAuth key, secret `mcp.oauth_key`), so a copied database or backup is useless.
 * - Scopes = tool groups chosen at creation, always limited to the groups currently enabled for remote.
 * - Optional expiry; revocable; last-used time + client IP (CF-Connecting-IP) are recorded.
 * - Accepted ONLY by the remote listener on `/mcp` (see `bearerVerifier`), never by the local listener, the OAuth
 *   endpoints or any other path. The OAuth flow is unchanged and its tokens (`mcp_at_…`) never reach this module.
 * - The same pending-approval rules, per-token rate limit and audit log apply as for OAuth clients (the listener
 *   handles those for any verified bearer).
 */
import { createHmac, randomBytes } from 'node:crypto';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { newId } from '../../db/ids';
import { mcpAccessTokens, type McpAccessToken } from '../../db/tables/mcpTokens';
import { mcpRemoteAudit } from '../../db/tables/mcpRemote';
import { MCP_GROUPS, scopeForGroup, type McpGroup } from '../groups';
import type { VerifiedAccess } from './oauth';

export const ACCESS_TOKEN_PREFIX = 'fos_';
/** `fos_` + 43 base64url characters (32 bytes). */
const TOKEN_RE = /^fos_[A-Za-z0-9_-]{43}$/;
/** Visible part kept for lists (prefix + 4 characters, ~24 bits: identifies, never authenticates). */
const DISPLAY_CHARS = ACCESS_TOKEN_PREFIX.length + 4;
/** Don't rewrite last-used on every call: once a minute or when the IP changes. */
const LAST_USED_WRITE_MS = 60_000;
export const MAX_ACCESS_TOKENS = 50;

export function isAccessTokenFormat(token: string): boolean {
  return TOKEN_RE.test(token);
}

export function generateAccessToken(): string {
  return ACCESS_TOKEN_PREFIX + randomBytes(32).toString('base64url');
}

export interface AccessTokenInfo {
  id: string;
  name: string;
  displayPrefix: string;
  groups: McpGroup[];
  expiresAt: string | null;
  clientNote: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  revokedAt: string | null;
  status: 'active' | 'expired' | 'revoked';
}

export interface CreateAccessTokenInput {
  name: string;
  groups: McpGroup[];
  expiresAt?: string | null;
  clientNote?: string | null;
}

export interface AccessTokenDeps {
  db: Db;
  /** HMAC key (shared with the OAuth service). */
  getKey: () => Buffer;
  /** Scopes the owner currently allows for remote connections (`tools:<group>`). */
  allowedScopes: () => string[];
  now?: () => Date;
  onChange?: () => void;
}

export class AccessTokenError extends Error {
  constructor(
    readonly code: 'validation_error' | 'not_found' | 'limit',
    message: string,
    readonly field?: string,
  ) {
    super(message);
  }
}

/** Audit `client_id` of a token's calls (kept apart from OAuth client ids). */
export const tokenClientId = (id: string) => `token:${id}`;

export class AccessTokenService {
  private readonly db: Db;
  private readonly now: () => Date;

  constructor(private readonly deps: AccessTokenDeps) {
    this.db = deps.db;
    this.now = deps.now ?? (() => new Date());
  }

  private hash(token: string): string {
    return createHmac('sha256', this.deps.getKey()).update(`access-token:${token}`, 'utf8').digest('hex');
  }

  private status(row: McpAccessToken, nowMs = this.now().getTime()): AccessTokenInfo['status'] {
    if (row.revokedAt) return 'revoked';
    if (row.expiresAt && new Date(row.expiresAt).getTime() <= nowMs) return 'expired';
    return 'active';
  }

  private info(row: McpAccessToken): AccessTokenInfo {
    return {
      id: row.id,
      name: row.name,
      displayPrefix: row.displayPrefix,
      groups: row.groups.filter((g): g is McpGroup => (MCP_GROUPS as readonly string[]).includes(g)),
      expiresAt: row.expiresAt,
      clientNote: row.clientNote,
      createdAt: row.createdAt,
      lastUsedAt: row.lastUsedAt,
      lastUsedIp: row.lastUsedIp,
      revokedAt: row.revokedAt,
      status: this.status(row),
    };
  }

  /** Create a token. The plain token is in the return value only; it cannot be shown again. */
  create(input: CreateAccessTokenInput): { token: string; info: AccessTokenInfo } {
    const name = input.name.trim();
    if (!name || name.length > 80)
      throw new AccessTokenError('validation_error', 'Give the token a name (max 80 characters)', 'name');
    const groups = [...new Set(input.groups)].filter((g) => (MCP_GROUPS as readonly string[]).includes(g));
    if (!groups.length)
      throw new AccessTokenError('validation_error', 'Choose at least one tool group', 'groups');
    const nowIso = this.now().toISOString();
    let expiresAt: string | null = null;
    if (input.expiresAt) {
      const t = new Date(input.expiresAt).getTime();
      if (!Number.isFinite(t) || t <= this.now().getTime())
        throw new AccessTokenError('validation_error', 'Expiry must be in the future', 'expiresAt');
      expiresAt = new Date(t).toISOString();
    }
    const note = input.clientNote?.trim() || null;
    if (note && note.length > 200)
      throw new AccessTokenError('validation_error', 'Note is too long (max 200 characters)', 'clientNote');
    const live = this.list().filter((t) => t.status === 'active').length;
    if (live >= MAX_ACCESS_TOKENS)
      throw new AccessTokenError('limit', `At most ${MAX_ACCESS_TOKENS} active tokens. Revoke unused ones.`);

    const token = generateAccessToken();
    const row = this.db
      .insert(mcpAccessTokens)
      .values({
        id: newId(),
        createdAt: nowIso,
        updatedAt: nowIso,
        name,
        displayPrefix: token.slice(0, DISPLAY_CHARS),
        tokenHash: this.hash(token),
        groups,
        expiresAt,
        clientNote: note,
      })
      .returning()
      .get();
    this.audit('access_token_created', row, true, groups.join(','));
    this.deps.onChange?.();
    return { token, info: this.info(row) };
  }

  list(): AccessTokenInfo[] {
    return this.db
      .select()
      .from(mcpAccessTokens)
      .where(isNull(mcpAccessTokens.deletedAt))
      .orderBy(desc(mcpAccessTokens.createdAt), desc(mcpAccessTokens.id))
      .all()
      .map((r) => this.info(r));
  }

  /** Revoke at once (the next request with it gets 401). Returns false for an unknown id. */
  revoke(id: string): boolean {
    const row = this.db.select().from(mcpAccessTokens).where(eq(mcpAccessTokens.id, id)).get();
    if (!row || row.deletedAt) return false;
    if (!row.revokedAt) {
      const nowIso = this.now().toISOString();
      this.db
        .update(mcpAccessTokens)
        .set({ revokedAt: nowIso, updatedAt: nowIso })
        .where(and(eq(mcpAccessTokens.id, id), isNull(mcpAccessTokens.revokedAt)))
        .run();
      this.audit('access_token_revoked', row, true, null);
      this.deps.onChange?.();
    }
    return true;
  }

  /**
   * Check a presented bearer. Returns the access (scopes = token groups ∩ remote groups) or null for anything
   * unknown, revoked, expired or malformed. Records last-used time and IP.
   */
  verify(token: string, ip: string | null): VerifiedAccess | null {
    if (!isAccessTokenFormat(token)) return null;
    const row = this.db
      .select()
      .from(mcpAccessTokens)
      .where(eq(mcpAccessTokens.tokenHash, this.hash(token)))
      .get();
    if (!row || row.deletedAt) return null;
    const now = this.now();
    if (this.status(row, now.getTime()) !== 'active') return null;
    const last = row.lastUsedAt ? new Date(row.lastUsedAt).getTime() : 0;
    if (now.getTime() - last >= LAST_USED_WRITE_MS || (ip && ip !== row.lastUsedIp)) {
      const nowIso = now.toISOString();
      this.db
        .update(mcpAccessTokens)
        .set({ lastUsedAt: nowIso, lastUsedIp: ip ?? row.lastUsedIp, updatedAt: nowIso })
        .where(eq(mcpAccessTokens.id, row.id))
        .run();
      this.deps.onChange?.();
    }
    const allowed = this.deps.allowedScopes();
    return {
      clientId: tokenClientId(row.id),
      clientName: `${row.name} (access token)`,
      scopes: row.groups.map((g) => scopeForGroup(g as McpGroup)).filter((s) => allowed.includes(s)),
      tokenId: `fos:${row.id}`,
    };
  }

  /** Remote-listener hook: only `fos_` tokens are looked at; everything else is left to OAuth. */
  readonly bearerVerifier = (token: string, ctx: { ip: string | null }): VerifiedAccess | null =>
    token.startsWith(ACCESS_TOKEN_PREFIX) ? this.verify(token, ctx.ip) : null;

  private audit(event: string, row: McpAccessToken, ok: boolean, detail: string | null): void {
    const nowIso = this.now().toISOString();
    this.db
      .insert(mcpRemoteAudit)
      .values({
        id: newId(),
        createdAt: nowIso,
        updatedAt: nowIso,
        at: nowIso,
        event,
        ok,
        clientId: tokenClientId(row.id),
        clientName: `${row.name} (access token)`,
        detail,
      })
      .run();
  }
}
