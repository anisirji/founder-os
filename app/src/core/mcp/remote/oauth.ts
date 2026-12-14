/**
 * Built-in OAuth 2.1 authorization server for the remote MCP (DECISIONS §32), following the MCP authorization
 * spec (2025-11-25) and what ChatGPT / Claude expect:
 *
 * - RFC 9728 protected-resource metadata + RFC 8414 authorization-server metadata (also served as
 *   openid-configuration), `authorization_response_iss_parameter_supported` (RFC 9207, `iss` on the redirect).
 * - Client registration: Client ID Metadata Documents (CIMD, client_id is an https URL) preferred, RFC 7591
 *   dynamic client registration as fallback. Public clients (`none`, PKCE only) and secret clients.
 * - Authorization code + PKCE S256 only. `resource` (RFC 8707) is bound into every code and token.
 * - Consent happens IN THE APP: the browser page only says "approve in the app on your Mac" with a short code,
 *   and waits. Nobody on the internet can get a token without the owner clicking Approve in Settings → MCP.
 * - Short-lived opaque access tokens (1 h) + rotating refresh tokens (30 d) with replay detection: reusing a
 *   rotated refresh token or an authorization code revokes the whole token family.
 * - Tokens and client secrets are stored only as HMAC-SHA256 hashes (key in safeStorage, `mcp.oauth_key`).
 * - Scopes = tool groups (`tools:core`, `tools:jobs`, `tools:extended`), limited to the groups the owner enabled
 *   for remote connections; the owner can narrow them on the consent card.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { newId } from '../../db/ids';
import {
  mcpOauthClients,
  mcpOauthTokens,
  mcpRemoteAudit,
  type McpOauthClient,
} from '../../db/tables/mcpRemote';
import { MCP_GROUPS, MCP_GROUP_INFO, groupForScope, scopeForGroup, type McpGroup } from '../groups';

export const ACCESS_TTL_SEC = 3600;
export const REFRESH_TTL_SEC = 30 * 24 * 3600;
export const CODE_TTL_SEC = 60;
export const CONSENT_TTL_SEC = 600;
/** Cap on registered-but-never-approved clients (DCR is open to anyone who knows the URL). */
export const MAX_UNAPPROVED_CLIENTS = 50;
/** Cap on sign-in requests waiting for the owner at the same time. */
export const MAX_PENDING_REQUESTS = 10;

export const OAUTH_PATHS = {
  protectedResource: '/.well-known/oauth-protected-resource',
  authServer: '/.well-known/oauth-authorization-server',
  openid: '/.well-known/openid-configuration',
  register: '/oauth/register',
  authorize: '/oauth/authorize',
  authorizeWait: '/oauth/authorize/wait',
  token: '/oauth/token',
  revoke: '/oauth/revoke',
} as const;

export interface OAuthJson {
  status: number;
  body: Record<string, unknown>;
  headers?: Record<string, string>;
}

export type AuthorizeOutcome =
  | { kind: 'error_page'; status: number; message: string }
  | { kind: 'redirect'; location: string }
  | { kind: 'wait'; requestId: string; displayCode: string; clientName: string };

export interface ConsentRequest {
  id: string;
  clientId: string;
  clientName: string;
  clientKind: 'dcr' | 'cimd';
  redirectHost: string;
  scopes: string[];
  displayCode: string;
  createdAt: string;
  expiresAt: string;
}

export interface VerifiedAccess {
  clientId: string;
  clientName: string;
  scopes: string[];
  tokenId: string;
}

export interface OAuthDeps {
  db: Db;
  /** HMAC key for token hashes (the controller keeps it in safeStorage). */
  getKey: () => Buffer;
  /** Scopes the owner currently allows for remote connections (from `mcp.groups.remote`). */
  allowedScopes: () => string[];
  now?: () => Date;
  /** CIMD: fetch a client metadata document. Default: guarded https fetch. Tests inject a fake. */
  fetchClientMetadata?: (url: string) => Promise<unknown>;
  /** Called when a new consent request waits for the owner (notification + UI refresh). */
  onConsentRequest?: (req: ConsentRequest) => void;
  /** Called after any change to clients / tokens / requests (UI refresh). */
  onChange?: () => void;
}

interface PendingRequest extends ConsentRequest {
  redirectUri: string;
  state: string | undefined;
  codeChallenge: string;
  resource: string;
  issuer: string;
  decision: null | { approved: boolean; scopes: string[] };
}

interface CodeRecord {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  scope: string;
  resource: string;
  familyId: string;
  expiresAt: number;
  used: boolean;
}

const b64url = (n: number) => randomBytes(n).toString('base64url');
const DISPLAY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function displayCode(): string {
  const bytes = randomBytes(6);
  let s = '';
  for (let i = 0; i < 6; i++) s += DISPLAY_ALPHABET[bytes[i]! % DISPLAY_ALPHABET.length];
  return `${s.slice(0, 3)}-${s.slice(3)}`;
}

export function s256(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb) && a.length === b.length;
}

export function isLoopbackRedirect(u: URL): boolean {
  const h = u.hostname.replace(/^\[|\]$/g, '');
  return u.protocol === 'http:' && (h === 'localhost' || h === '127.0.0.1' || h === '::1');
}

/** Registered redirect URIs: https (any host) or http on a loopback host (native apps, RFC 8252). No fragments. */
export function validRedirectUri(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length > 2000) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.hash || u.username || u.password) return false;
  return u.protocol === 'https:' || isLoopbackRedirect(u);
}

/** Exact match, except loopback http redirects where the port may differ (RFC 8252 §7.3). */
export function redirectMatches(registered: string[], presented: string): boolean {
  if (registered.includes(presented)) return true;
  let p: URL;
  try {
    p = new URL(presented);
  } catch {
    return false;
  }
  if (!isLoopbackRedirect(p)) return false;
  return registered.some((r) => {
    try {
      const u = new URL(r);
      return (
        isLoopbackRedirect(u) &&
        u.hostname === p.hostname &&
        u.pathname === p.pathname &&
        u.search === p.search
      );
    } catch {
      return false;
    }
  });
}

export function isCimdClientId(id: string): boolean {
  try {
    const u = new URL(id);
    return u.protocol === 'https:' && u.pathname.length > 1 && !u.hash;
  } catch {
    return false;
  }
}

/** Guarded fetch for client metadata documents: https only, public hostnames only, 5 s, 64 KiB. */
export async function defaultFetchClientMetadata(url: string): Promise<unknown> {
  const u = new URL(url);
  if (u.protocol !== 'https:') throw new Error('client metadata must be https');
  const host = u.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^[\d.]+$/.test(host) ||
    host.includes(':')
  ) {
    throw new Error('client metadata host must be a public DNS name');
  }
  const res = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    headers: { accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`client metadata fetch failed: HTTP ${res.status}`);
  const text = await res.text();
  if (text.length > 64 * 1024) throw new Error('client metadata document too large');
  return JSON.parse(text) as unknown;
}

function parseScope(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  return [...new Set(raw.split(/[ \t]+/).filter(Boolean))];
}

const GROUP_SCOPES = new Set<string>(MCP_GROUPS.map(scopeForGroup));

export function scopesToGroups(scopes: Iterable<string>): McpGroup[] {
  const out: McpGroup[] = [];
  for (const s of scopes) {
    const g = groupForScope(s);
    if (g && !out.includes(g)) out.push(g);
  }
  return out;
}

export class OAuthService {
  private readonly db: Db;
  private readonly now: () => Date;
  private readonly fetchMeta: (url: string) => Promise<unknown>;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly codes = new Map<string, CodeRecord>();

  constructor(private readonly deps: OAuthDeps) {
    this.db = deps.db;
    this.now = deps.now ?? (() => new Date());
    this.fetchMeta = deps.fetchClientMetadata ?? defaultFetchClientMetadata;
  }

  private hash(value: string): string {
    return createHmac('sha256', this.deps.getKey()).update(value, 'utf8').digest('hex');
  }

  private nowIso(): string {
    return this.now().toISOString();
  }

  private changed(): void {
    this.deps.onChange?.();
  }

  // ---------------------------------------------------------------- metadata

  static resourceUrl(base: string): string {
    return `${base}/mcp`;
  }

  protectedResourceMetadata(base: string): Record<string, unknown> {
    return {
      resource: OAuthService.resourceUrl(base),
      authorization_servers: [base],
      scopes_supported: this.deps.allowedScopes(),
      bearer_methods_supported: ['header'],
      resource_name: 'Founder OS MCP',
    };
  }

  authServerMetadata(base: string): Record<string, unknown> {
    return {
      issuer: base,
      authorization_endpoint: `${base}${OAUTH_PATHS.authorize}`,
      token_endpoint: `${base}${OAUTH_PATHS.token}`,
      registration_endpoint: `${base}${OAUTH_PATHS.register}`,
      revocation_endpoint: `${base}${OAUTH_PATHS.revoke}`,
      scopes_supported: [...this.deps.allowedScopes(), 'offline_access'],
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    };
  }

  // ---------------------------------------------------------------- clients

  private getClientRow(id: string): McpOauthClient | undefined {
    return this.db
      .select()
      .from(mcpOauthClients)
      .where(and(eq(mcpOauthClients.id, id), isNull(mcpOauthClients.deletedAt)))
      .get();
  }

  private pruneUnapproved(): void {
    const rows = this.db
      .select({ id: mcpOauthClients.id })
      .from(mcpOauthClients)
      .where(and(isNull(mcpOauthClients.approvedAt), isNull(mcpOauthClients.deletedAt)))
      .orderBy(desc(mcpOauthClients.createdAt))
      .all();
    const extra = rows.slice(MAX_UNAPPROVED_CLIENTS - 1).map((r) => r.id);
    if (extra.length) this.db.delete(mcpOauthClients).where(inArray(mcpOauthClients.id, extra)).run();
  }

  /** RFC 7591 dynamic client registration. */
  register(body: unknown): OAuthJson {
    const bad = (description: string, error = 'invalid_client_metadata'): OAuthJson => ({
      status: 400,
      body: { error, error_description: description },
    });
    if (!body || typeof body !== 'object' || Array.isArray(body)) return bad('Body must be a JSON object');
    const b = body as Record<string, unknown>;
    const uris = b.redirect_uris;
    if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10)
      return bad('redirect_uris must list 1-10 URIs', 'invalid_redirect_uri');
    if (!uris.every(validRedirectUri))
      return bad(
        'redirect_uris must be https URLs or http loopback URLs without fragments',
        'invalid_redirect_uri',
      );
    const method = (b.token_endpoint_auth_method as string | undefined) ?? 'none';
    if (!['none', 'client_secret_post', 'client_secret_basic'].includes(method))
      return bad(`token_endpoint_auth_method ${method} is not supported`);
    const grants = (b.grant_types as unknown[] | undefined) ?? ['authorization_code'];
    if (!Array.isArray(grants) || grants.some((g) => g !== 'authorization_code' && g !== 'refresh_token'))
      return bad('grant_types may only contain authorization_code and refresh_token');
    const responseTypes = (b.response_types as unknown[] | undefined) ?? ['code'];
    if (!Array.isArray(responseTypes) || responseTypes.some((r) => r !== 'code'))
      return bad('response_types may only contain code');
    const name =
      typeof b.client_name === 'string' && b.client_name.trim()
        ? b.client_name.trim().slice(0, 80)
        : 'MCP client';
    const clientUri =
      typeof b.client_uri === 'string' && /^https:\/\//.test(b.client_uri) ? b.client_uri : null;

    this.pruneUnapproved();
    const id = `mcp_${b64url(18)}`;
    const secret = method === 'none' ? null : b64url(32);
    const now = this.nowIso();
    this.db
      .insert(mcpOauthClients)
      .values({
        id,
        createdAt: now,
        updatedAt: now,
        kind: 'dcr',
        clientName: name,
        clientUri,
        redirectUris: uris as string[],
        authMethod: method,
        secretHash: secret ? this.hash(secret) : null,
      })
      .run();
    this.changed();
    return {
      status: 201,
      body: {
        client_id: id,
        client_id_issued_at: Math.floor(this.now().getTime() / 1000),
        ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
        client_name: name,
        redirect_uris: uris,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: method,
      },
    };
  }

  /** Resolve a client_id: a registered DCR client, or a CIMD URL (fetched, validated and cached as a row). */
  async resolveClient(clientId: string): Promise<McpOauthClient | null> {
    const row = this.getClientRow(clientId);
    if (row && (row.kind === 'dcr' || this.cimdFresh(row))) return row.revokedAt ? null : row;
    if (!isCimdClientId(clientId)) return null;
    if (row?.revokedAt) return null;
    let doc: unknown;
    try {
      doc = await this.fetchMeta(clientId);
    } catch {
      return row ?? null;
    }
    if (!doc || typeof doc !== 'object') return null;
    const d = doc as Record<string, unknown>;
    if (d.client_id !== clientId) return null;
    const uris = d.redirect_uris;
    if (!Array.isArray(uris) || !uris.length || !uris.every(validRedirectUri)) return null;
    const method = (d.token_endpoint_auth_method as string | undefined) ?? 'none';
    if (method !== 'none') return null; // CIMD clients are public (private_key_jwt is not supported here)
    const name =
      typeof d.client_name === 'string' && d.client_name.trim()
        ? d.client_name.trim().slice(0, 80)
        : new URL(clientId).hostname;
    const now = this.nowIso();
    if (row) {
      this.db
        .update(mcpOauthClients)
        .set({ clientName: name, redirectUris: uris as string[], updatedAt: now })
        .where(eq(mcpOauthClients.id, clientId))
        .run();
    } else {
      this.pruneUnapproved();
      this.db
        .insert(mcpOauthClients)
        .values({
          id: clientId,
          createdAt: now,
          updatedAt: now,
          kind: 'cimd',
          clientName: name,
          clientUri: typeof d.client_uri === 'string' ? d.client_uri : null,
          redirectUris: uris as string[],
          authMethod: 'none',
        })
        .run();
    }
    this.changed();
    return this.getClientRow(clientId) ?? null;
  }

  /** CIMD documents are re-fetched after an hour. */
  private cimdFresh(row: McpOauthClient): boolean {
    return this.now().getTime() - new Date(row.updatedAt).getTime() < 3600_000;
  }

  // ---------------------------------------------------------------- authorize + consent

  async authorize(params: URLSearchParams, base: string): Promise<AuthorizeOutcome> {
    this.expire();
    const clientId = params.get('client_id') ?? '';
    const redirectUri = params.get('redirect_uri') ?? '';
    const client = clientId ? await this.resolveClient(clientId) : null;
    if (!client) return { kind: 'error_page', status: 400, message: 'Unknown or revoked client.' };
    if (!redirectUri || !redirectMatches(client.redirectUris, redirectUri))
      return {
        kind: 'error_page',
        status: 400,
        message: 'The redirect address is not registered for this client.',
      };

    const state = params.get('state') ?? undefined;
    const fail = (error: string, description: string): AuthorizeOutcome => ({
      kind: 'redirect',
      location: withParams(redirectUri, { error, error_description: description, state, iss: base }),
    });
    if (params.get('response_type') !== 'code')
      return fail('unsupported_response_type', 'Only response_type=code is supported');
    const challenge = params.get('code_challenge') ?? '';
    if (params.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(challenge))
      return fail('invalid_request', 'PKCE with code_challenge_method=S256 is required');
    const resource = params.get('resource') ?? OAuthService.resourceUrl(base);
    if (!sameResource(resource, OAuthService.resourceUrl(base)))
      return fail('invalid_target', 'resource must be this MCP server');
    const scoped = this.resolveRequestedScopes(params.get('scope'));
    if ('error' in scoped) return fail('invalid_scope', scoped.error);

    const now = this.now();
    const req: PendingRequest = {
      id: b64url(32),
      clientId: client.id,
      clientName: client.clientName,
      clientKind: client.kind,
      redirectHost: new URL(redirectUri).host,
      scopes: scoped.scopes,
      displayCode: displayCode(),
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + CONSENT_TTL_SEC * 1000).toISOString(),
      redirectUri,
      state,
      codeChallenge: challenge,
      resource: OAuthService.resourceUrl(base),
      issuer: base,
      decision: null,
    };
    // Bound the waiting list (each request notifies the owner): the oldest undecided ones go first.
    const waiting = [...this.pending.values()].filter((r) => !r.decision);
    for (const old of waiting.slice(0, Math.max(0, waiting.length - (MAX_PENDING_REQUESTS - 1))))
      this.pending.delete(old.id);
    this.pending.set(req.id, req);
    this.deps.onConsentRequest?.(publicRequest(req));
    this.changed();
    return { kind: 'wait', requestId: req.id, displayCode: req.displayCode, clientName: req.clientName };
  }

  /** Unknown scopes (openid, offline_access...) are ignored; known group scopes outside the remote set are errors. */
  resolveRequestedScopes(raw: string | null | undefined): { scopes: string[] } | { error: string } {
    const allowed = this.deps.allowedScopes();
    if (!allowed.length) return { error: 'No tool groups are enabled for remote connections' };
    const requested = parseScope(raw).filter((s) => GROUP_SCOPES.has(s));
    if (!requested.length) return { scopes: allowed };
    const denied = requested.filter((s) => !allowed.includes(s));
    if (denied.length) return { error: `Scope not available for remote connections: ${denied.join(' ')}` };
    return { scopes: requested };
  }

  /** The browser page polls this until the owner decides in the app. */
  pollAuthorize(requestId: string): AuthorizeOutcome {
    this.expire();
    const req = this.pending.get(requestId);
    if (!req)
      return {
        kind: 'error_page',
        status: 400,
        message: 'This sign-in request expired. Start again from your AI app.',
      };
    if (!req.decision)
      return { kind: 'wait', requestId, displayCode: req.displayCode, clientName: req.clientName };
    this.pending.delete(requestId);
    this.changed();
    if (!req.decision.approved)
      return {
        kind: 'redirect',
        location: withParams(req.redirectUri, {
          error: 'access_denied',
          error_description: 'The owner declined this connection',
          state: req.state,
          iss: req.issuer,
        }),
      };
    const code = b64url(32);
    this.codes.set(this.hash(code), {
      clientId: req.clientId,
      redirectUri: req.redirectUri,
      codeChallenge: req.codeChallenge,
      scope: req.decision.scopes.join(' '),
      resource: req.resource,
      familyId: newId(),
      expiresAt: this.now().getTime() + CODE_TTL_SEC * 1000,
      used: false,
    });
    return {
      kind: 'redirect',
      location: withParams(req.redirectUri, { code, state: req.state, iss: req.issuer }),
    };
  }

  listRequests(): ConsentRequest[] {
    this.expire();
    return [...this.pending.values()].filter((r) => !r.decision).map(publicRequest);
  }

  /** Owner decision from Settings → MCP. `scopes` may only narrow the requested set. */
  decide(id: string, approve: boolean, scopes?: string[]): ConsentRequest {
    this.expire();
    const req = this.pending.get(id);
    if (!req || req.decision) throw new Error('not_found');
    let granted = req.scopes;
    if (approve && scopes) {
      granted = req.scopes.filter((s) => scopes.includes(s));
      if (!granted.length) throw new Error('no_scopes');
    }
    req.decision = { approved: approve, scopes: granted };
    if (approve) {
      this.db
        .update(mcpOauthClients)
        .set({ approvedAt: this.nowIso(), updatedAt: this.nowIso() })
        .where(eq(mcpOauthClients.id, req.clientId))
        .run();
    }
    this.audit({
      event: approve ? 'consent_approved' : 'consent_denied',
      clientId: req.clientId,
      clientName: req.clientName,
      ok: true,
      detail: granted.join(' '),
    });
    this.changed();
    return publicRequest(req);
  }

  private expire(): void {
    const t = this.now().getTime();
    for (const [id, r] of this.pending) if (new Date(r.expiresAt).getTime() <= t) this.pending.delete(id);
    for (const [h, c] of this.codes) if (c.expiresAt <= t - 600_000) this.codes.delete(h);
  }

  // ---------------------------------------------------------------- token endpoint

  /** Client authentication for the token / revocation endpoints. */
  private async authenticateClient(
    form: URLSearchParams,
    authorization: string | undefined,
  ): Promise<McpOauthClient | OAuthJson> {
    let clientId = form.get('client_id') ?? '';
    let secret = form.get('client_secret') ?? undefined;
    if (authorization?.toLowerCase().startsWith('basic ')) {
      try {
        const decoded = Buffer.from(authorization.slice(6).trim(), 'base64').toString('utf8');
        const i = decoded.indexOf(':');
        clientId = decodeURIComponent(decoded.slice(0, i));
        secret = decodeURIComponent(decoded.slice(i + 1));
      } catch {
        return invalidClient();
      }
    }
    if (!clientId) return invalidClient();
    const client = await this.resolveClient(clientId);
    if (!client) return invalidClient();
    if (client.authMethod === 'none') {
      if (secret) return invalidClient();
      return client;
    }
    if (!secret || !client.secretHash || !safeEqual(this.hash(secret), client.secretHash))
      return invalidClient();
    // Either secret method is accepted for a secret client (interop); a public client never sends one.
    return client;
  }

  async token(form: URLSearchParams, authorization: string | undefined, base: string): Promise<OAuthJson> {
    this.expire();
    const client = await this.authenticateClient(form, authorization);
    if ('status' in client) return client;
    const grant = form.get('grant_type');
    if (grant === 'authorization_code') return this.exchangeCode(client, form, base);
    if (grant === 'refresh_token') return this.refresh(client, form, base);
    return oauthError(
      400,
      'unsupported_grant_type',
      'grant_type must be authorization_code or refresh_token',
    );
  }

  private exchangeCode(client: McpOauthClient, form: URLSearchParams, base: string): OAuthJson {
    const code = form.get('code') ?? '';
    const rec = code ? this.codes.get(this.hash(code)) : undefined;
    if (!rec || rec.clientId !== client.id)
      return oauthError(400, 'invalid_grant', 'Unknown authorization code');
    if (rec.used) {
      // Code replay: revoke everything issued from it (RFC 6749 §4.1.2).
      this.revokeFamily(rec.familyId);
      return oauthError(400, 'invalid_grant', 'Authorization code was already used');
    }
    if (rec.expiresAt <= this.now().getTime())
      return oauthError(400, 'invalid_grant', 'Authorization code expired');
    if (form.get('redirect_uri') !== rec.redirectUri)
      return oauthError(400, 'invalid_grant', 'redirect_uri does not match');
    const verifier = form.get('code_verifier') ?? '';
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || !safeEqual(s256(verifier), rec.codeChallenge))
      return oauthError(400, 'invalid_grant', 'PKCE verification failed');
    const resource = form.get('resource');
    if (resource && !sameResource(resource, rec.resource))
      return oauthError(400, 'invalid_target', 'resource mismatch');
    if (!sameResource(rec.resource, OAuthService.resourceUrl(base)))
      return oauthError(400, 'invalid_grant', 'This code was issued for another address of this server');
    rec.used = true;
    const scope = this.limitToAllowed(rec.scope.split(' '));
    if (!scope.length)
      return oauthError(400, 'invalid_scope', 'No granted tool group is still enabled for remote use');
    const out = this.issue(client, scope, rec.resource, rec.familyId);
    this.audit({
      event: 'token',
      clientId: client.id,
      clientName: client.clientName,
      ok: true,
      detail: 'authorization_code',
    });
    return out;
  }

  private refresh(client: McpOauthClient, form: URLSearchParams, base: string): OAuthJson {
    const presented = form.get('refresh_token') ?? '';
    const row = presented
      ? this.db
          .select()
          .from(mcpOauthTokens)
          .where(eq(mcpOauthTokens.tokenHash, this.hash(presented)))
          .get()
      : undefined;
    if (!row || row.kind !== 'refresh' || row.clientId !== client.id)
      return oauthError(400, 'invalid_grant', 'Unknown refresh token');
    if (row.usedAt) {
      this.revokeFamily(row.familyId);
      this.audit({
        event: 'refresh_replay',
        clientId: client.id,
        clientName: client.clientName,
        ok: false,
        detail: 'family revoked',
      });
      return oauthError(400, 'invalid_grant', 'Refresh token was already used; the connection was revoked');
    }
    if (row.revokedAt || new Date(row.expiresAt).getTime() <= this.now().getTime())
      return oauthError(400, 'invalid_grant', 'Refresh token expired or revoked');
    if (!sameResource(row.resource, OAuthService.resourceUrl(base)))
      return oauthError(400, 'invalid_grant', 'Refresh token was issued for another address of this server');
    const resource = form.get('resource');
    if (resource && !sameResource(resource, row.resource))
      return oauthError(400, 'invalid_target', 'resource mismatch');
    const original = row.scope.split(' ').filter(Boolean);
    const asked = parseScope(form.get('scope')).filter((s) => GROUP_SCOPES.has(s));
    if (asked.some((s) => !original.includes(s)))
      return oauthError(400, 'invalid_scope', 'A refresh cannot widen the granted scope');
    const scope = this.limitToAllowed(asked.length ? asked : original);
    if (!scope.length)
      return oauthError(400, 'invalid_scope', 'No granted tool group is still enabled for remote use');
    const now = this.nowIso();
    this.db
      .update(mcpOauthTokens)
      .set({ usedAt: now, updatedAt: now })
      .where(eq(mcpOauthTokens.id, row.id))
      .run();
    // The previous access tokens of this family stay valid until they expire (short-lived).
    const out = this.issue(client, scope, row.resource, row.familyId);
    this.audit({
      event: 'token',
      clientId: client.id,
      clientName: client.clientName,
      ok: true,
      detail: 'refresh_token',
    });
    return out;
  }

  private limitToAllowed(scopes: string[]): string[] {
    const allowed = this.deps.allowedScopes();
    return scopes.filter((s) => allowed.includes(s));
  }

  private issue(client: McpOauthClient, scope: string[], resource: string, familyId: string): OAuthJson {
    const access = `mcp_at_${b64url(32)}`;
    const refresh = `mcp_rt_${b64url(32)}`;
    const now = this.now();
    const nowIso = now.toISOString();
    const base = {
      createdAt: nowIso,
      updatedAt: nowIso,
      clientId: client.id,
      scope: scope.join(' '),
      resource,
      familyId,
    };
    this.db
      .insert(mcpOauthTokens)
      .values([
        {
          ...base,
          id: newId(),
          kind: 'access',
          tokenHash: this.hash(access),
          expiresAt: new Date(now.getTime() + ACCESS_TTL_SEC * 1000).toISOString(),
        },
        {
          ...base,
          id: newId(),
          kind: 'refresh',
          tokenHash: this.hash(refresh),
          expiresAt: new Date(now.getTime() + REFRESH_TTL_SEC * 1000).toISOString(),
        },
      ])
      .run();
    this.db
      .update(mcpOauthClients)
      .set({ lastUsedAt: nowIso })
      .where(eq(mcpOauthClients.id, client.id))
      .run();
    this.changed();
    return {
      status: 200,
      body: {
        access_token: access,
        token_type: 'Bearer',
        expires_in: ACCESS_TTL_SEC,
        refresh_token: refresh,
        scope: scope.join(' '),
      },
    };
  }

  private revokeFamily(familyId: string): void {
    const now = this.nowIso();
    this.db
      .update(mcpOauthTokens)
      .set({ revokedAt: now, updatedAt: now })
      .where(and(eq(mcpOauthTokens.familyId, familyId), isNull(mcpOauthTokens.revokedAt)))
      .run();
    this.changed();
  }

  /** RFC 7009: always 200 for a known client, whatever the token. Revoking a refresh token revokes its family. */
  async revoke(form: URLSearchParams, authorization: string | undefined): Promise<OAuthJson> {
    const client = await this.authenticateClient(form, authorization);
    if ('status' in client) return client;
    const token = form.get('token') ?? '';
    if (token) {
      const row = this.db
        .select()
        .from(mcpOauthTokens)
        .where(eq(mcpOauthTokens.tokenHash, this.hash(token)))
        .get();
      if (row && row.clientId === client.id) {
        if (row.kind === 'refresh') this.revokeFamily(row.familyId);
        else {
          const now = this.nowIso();
          this.db
            .update(mcpOauthTokens)
            .set({ revokedAt: now, updatedAt: now })
            .where(eq(mcpOauthTokens.id, row.id))
            .run();
          this.changed();
        }
        this.audit({
          event: 'revoke',
          clientId: client.id,
          clientName: client.clientName,
          ok: true,
          detail: row.kind,
        });
      }
    }
    return { status: 200, body: {} };
  }

  // ---------------------------------------------------------------- resource server side

  /** Validate a bearer access token for `resource`. Scopes are limited to the groups currently enabled for remote. */
  verifyAccess(token: string, resource: string): VerifiedAccess | null {
    if (!token.startsWith('mcp_at_')) return null;
    const row = this.db
      .select()
      .from(mcpOauthTokens)
      .where(eq(mcpOauthTokens.tokenHash, this.hash(token)))
      .get();
    if (!row || row.kind !== 'access' || row.revokedAt) return null;
    if (new Date(row.expiresAt).getTime() <= this.now().getTime()) return null;
    if (!sameResource(row.resource, resource)) return null;
    const client = this.getClientRow(row.clientId);
    if (!client || client.revokedAt) return null;
    return {
      clientId: client.id,
      clientName: client.clientName,
      scopes: this.limitToAllowed(row.scope.split(' ').filter(Boolean)),
      tokenId: row.id,
    };
  }

  // ---------------------------------------------------------------- owner management

  listClients(): Array<{
    id: string;
    kind: 'dcr' | 'cimd';
    name: string;
    redirectHosts: string[];
    scopes: string[];
    approvedAt: string | null;
    lastUsedAt: string | null;
    createdAt: string;
    activeTokens: number;
  }> {
    const nowIso = this.nowIso();
    const clients = this.db
      .select()
      .from(mcpOauthClients)
      .where(and(isNull(mcpOauthClients.deletedAt), isNull(mcpOauthClients.revokedAt)))
      .orderBy(desc(mcpOauthClients.createdAt))
      .all()
      .filter((c) => c.approvedAt);
    return clients.map((c) => {
      const live = this.db
        .select()
        .from(mcpOauthTokens)
        .where(and(eq(mcpOauthTokens.clientId, c.id), isNull(mcpOauthTokens.revokedAt)))
        .all()
        .filter((t) => t.expiresAt > nowIso && !(t.kind === 'refresh' && t.usedAt));
      const scopes = [...new Set(live.flatMap((t) => t.scope.split(' ').filter(Boolean)))];
      return {
        id: c.id,
        kind: c.kind,
        name: c.clientName,
        redirectHosts: [...new Set(c.redirectUris.map((u) => safeHost(u)))],
        scopes,
        approvedAt: c.approvedAt,
        lastUsedAt: c.lastUsedAt,
        createdAt: c.createdAt,
        activeTokens: live.length,
      };
    });
  }

  /** Revoke a client and every token it holds. A DCR client must register again; a CIMD client must re-consent. */
  revokeClient(id: string): boolean {
    const row = this.getClientRow(id);
    if (!row) return false;
    const now = this.nowIso();
    this.db
      .update(mcpOauthTokens)
      .set({ revokedAt: now, updatedAt: now })
      .where(and(eq(mcpOauthTokens.clientId, id), isNull(mcpOauthTokens.revokedAt)))
      .run();
    if (row.kind === 'cimd') {
      // CIMD client ids are stable URLs: forget the row so a later connection starts from a fresh consent.
      this.db.delete(mcpOauthClients).where(eq(mcpOauthClients.id, id)).run();
    } else {
      this.db
        .update(mcpOauthClients)
        .set({ revokedAt: now, updatedAt: now })
        .where(eq(mcpOauthClients.id, id))
        .run();
    }
    for (const [k, r] of this.pending) if (r.clientId === id) this.pending.delete(k);
    for (const [k, c] of this.codes) if (c.clientId === id) this.codes.delete(k);
    this.audit({ event: 'client_revoked', clientId: id, clientName: row.clientName, ok: true });
    this.changed();
    return true;
  }

  /** Revoke every client and token (e.g. when the owner rotates the OAuth key). */
  revokeAll(): void {
    const now = this.nowIso();
    this.db
      .update(mcpOauthTokens)
      .set({ revokedAt: now, updatedAt: now })
      .where(isNull(mcpOauthTokens.revokedAt))
      .run();
    this.pending.clear();
    this.codes.clear();
    this.changed();
  }

  audit(row: {
    event: string;
    ok: boolean;
    clientId?: string | null;
    clientName?: string | null;
    tool?: string | null;
    detail?: string | null;
    batchId?: string | null;
    ip?: string | null;
  }): void {
    const now = this.nowIso();
    this.db
      .insert(mcpRemoteAudit)
      .values({
        id: newId(),
        createdAt: now,
        updatedAt: now,
        at: now,
        event: row.event,
        ok: row.ok,
        clientId: row.clientId ?? null,
        clientName: row.clientName ?? null,
        tool: row.tool ?? null,
        detail: row.detail?.slice(0, 300) ?? null,
        batchId: row.batchId ?? null,
        ip: row.ip ?? null,
      })
      .run();
  }

  listAudit(limit = 50) {
    return this.db
      .select()
      .from(mcpRemoteAudit)
      .orderBy(desc(mcpRemoteAudit.at), desc(mcpRemoteAudit.id))
      .limit(limit)
      .all();
  }
}

export function groupScopes(groups: Iterable<McpGroup>): string[] {
  return [...groups].map((g) => MCP_GROUP_INFO[g].scope);
}

function publicRequest(r: PendingRequest): ConsentRequest {
  return {
    id: r.id,
    clientId: r.clientId,
    clientName: r.clientName,
    clientKind: r.clientKind,
    redirectHost: r.redirectHost,
    scopes: r.scopes,
    displayCode: r.displayCode,
    createdAt: r.createdAt,
    expiresAt: r.expiresAt,
  };
}

function safeHost(u: string): string {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
}

function sameResource(a: string, b: string): boolean {
  const norm = (s: string) => s.replace(/\/+$/, '').toLowerCase();
  return norm(a) === norm(b);
}

function withParams(uri: string, params: Record<string, string | undefined>): string {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
  return u.toString();
}

function oauthError(status: number, error: string, description: string): OAuthJson {
  return { status, body: { error, error_description: description } };
}

function invalidClient(): OAuthJson {
  return {
    status: 401,
    body: { error: 'invalid_client', error_description: 'Client authentication failed' },
    headers: { 'www-authenticate': 'Basic realm="mcp-oauth"' },
  };
}
