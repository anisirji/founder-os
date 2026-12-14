/**
 * Remote MCP listener (DECISIONS §32). A separate 127.0.0.1 port that only the Cloudflare tunnel forwards to.
 * It serves exactly: the MCP endpoint (`/mcp`, OAuth access tokens only — the local bearer token is never
 * accepted here) and the OAuth 2.1 discovery / registration / authorize / token / revoke endpoints.
 *
 * Network checks: the TCP peer must be loopback (cloudflared runs on this Mac) and the Host header must be the
 * current tunnel hostname. Every request is rate limited per client IP (Cloudflare's CF-Connecting-IP) and MCP
 * calls per token. Every tool call and OAuth event is written to the remote audit log.
 */
import {
  createServer,
  type IncomingMessage,
  type Server as HttpServer,
  type ServerResponse,
} from 'node:http';
import { isLoopbackAddress, parseBearer } from '../security';
import { createMcpProtocol, HttpError, readJsonBody, sendError } from '../server';
import { errText } from '../tools';
import { silentLogger, type McpCommandDef, type McpLogger, type RunCommand } from '../types';
import { OAUTH_PATHS, OAuthService, type OAuthJson, type VerifiedAccess } from './oauth';
import { remoteHttpHook } from './hook';
import { errorPage, PAGE_HEADERS, waitPage } from './pages';
import { DEFAULT_REMOTE_RATE_RULES, RateLimiter, type RateRule } from './rateLimit';

export interface StartRemoteServerOptions {
  /** 127.0.0.1 port the tunnel forwards to (0 = random, tests). */
  port: number;
  /** Current public base URL (https://host, no trailing slash), or null while the tunnel has no URL. */
  publicUrl: () => string | null;
  oauth: OAuthService;
  commands: Iterable<McpCommandDef>;
  runCommand: RunCommand;
  /** Tool names a token with these scopes may use (scopes ∩ groups enabled for remote). */
  toolsForScopes: (scopes: string[]) => ReadonlySet<string>;
  newBatchId?: () => string;
  logger?: McpLogger;
  serverInfo?: { name?: string; version?: string };
  instructions?: string;
  rateRules?: Record<string, RateRule>;
  maxBodyBytes?: number;
  /**
   * Extra bearer verifier for `/mcp` only, tried when the bearer is not an OAuth access token (DECISIONS §36:
   * per-device `fos_` access tokens, see ./accessTokens.ts). Never consulted on any other path.
   */
  extraBearer?: (token: string, ctx: { ip: string | null }) => VerifiedAccess | null;
}

export interface RemoteServerHandle {
  port: number;
  stop(): Promise<void>;
}

function sendJson(res: ServerResponse, r: OAuthJson): void {
  res.writeHead(r.status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    pragma: 'no-cache',
    ...(r.headers ?? {}),
  });
  res.end(JSON.stringify(r.body));
}

function sendHtml(res: ServerResponse, status: number, html: string): void {
  res.writeHead(status, PAGE_HEADERS);
  res.end(html);
}

function readForm(req: IncomingMessage, limit: number): Promise<URLSearchParams> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new HttpError(413, 'Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      const type = (req.headers['content-type'] ?? '').toLowerCase();
      if (type.includes('application/json')) {
        try {
          const obj = JSON.parse(text || '{}') as Record<string, unknown>;
          const p = new URLSearchParams();
          for (const [k, v] of Object.entries(obj)) if (typeof v === 'string') p.set(k, v);
          resolve(p);
        } catch {
          reject(new HttpError(400, 'Body is not valid JSON'));
        }
        return;
      }
      resolve(new URLSearchParams(text));
    });
    req.on('error', reject);
  });
}

/** Host header (port stripped) equals the public hostname. */
export function hostMatches(hostHeader: string | undefined, publicUrl: string): boolean {
  if (!hostHeader) return false;
  try {
    return (
      new URL(`http://${hostHeader}`).hostname.toLowerCase() === new URL(publicUrl).hostname.toLowerCase()
    );
  } catch {
    return false;
  }
}

/** JSON-RPC method + tool name of a single request (batches are not used by current MCP clients). */
function rpcInfo(body: unknown): { method: string | null; tool: string | null } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { method: null, tool: null };
  const b = body as { method?: unknown; params?: { name?: unknown } };
  return {
    method: typeof b.method === 'string' ? b.method : null,
    tool: b.method === 'tools/call' && typeof b.params?.name === 'string' ? b.params.name : null,
  };
}

export async function startRemoteMcpServer(opts: StartRemoteServerOptions): Promise<RemoteServerHandle> {
  const logger = opts.logger ?? silentLogger;
  const oauth = opts.oauth;
  const limiter = new RateLimiter(opts.rateRules ?? DEFAULT_REMOTE_RATE_RULES);
  const maxBody = opts.maxBodyBytes ?? 1024 * 1024;
  const protocol = createMcpProtocol({
    commands: opts.commands,
    runCommand: opts.runCommand,
    ...(opts.newBatchId ? { newBatchId: opts.newBatchId } : {}),
    logger,
    ...(opts.serverInfo ? { serverInfo: opts.serverInfo } : {}),
    ...(opts.instructions ? { instructions: opts.instructions } : {}),
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!isLoopbackAddress(req.socket.remoteAddress)) return sendError(res, 403, 'Forbidden');
    const base = opts.publicUrl();
    if (!base) return sendError(res, 503, 'Remote access is not connected');
    if (!hostMatches(req.headers.host, base)) {
      logger.warn('MCP remote: rejected Host', { host: req.headers.host });
      return sendError(res, 403, 'Forbidden: unknown host');
    }
    // Other modules on the same hostname (the web version); MCP, OAuth and /.well-known stay below.
    const extra = remoteHttpHook();
    if (extra && (await extra(req, res, { publicUrl: base }))) return;
    const ipHeader = req.headers['cf-connecting-ip'];
    const ip = (Array.isArray(ipHeader) ? ipHeader[0] : ipHeader) ?? req.socket.remoteAddress ?? 'unknown';
    const limited = (bucket: string, key: string): boolean => {
      const wait = limiter.take(bucket, key);
      if (!wait) return false;
      oauth.audit({ event: 'rate_limited', ok: false, detail: bucket, ip });
      sendError(res, 429, 'Too many requests', { 'retry-after': String(wait) });
      return true;
    };
    if (limited('ip', ip)) return;

    const url = new URL(req.url ?? '/', base);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = req.method ?? 'GET';
    const resource = OAuthService.resourceUrl(base);
    const prmUrl = `${base}${OAUTH_PATHS.protectedResource}/mcp`;

    // ---- discovery
    if (path === OAUTH_PATHS.protectedResource || path === `${OAUTH_PATHS.protectedResource}/mcp`) {
      if (method !== 'GET') return sendError(res, 405, 'Method not allowed', { allow: 'GET' });
      return sendJson(res, { status: 200, body: oauth.protectedResourceMetadata(base) });
    }
    if (
      path === OAUTH_PATHS.authServer ||
      path === OAUTH_PATHS.openid ||
      path === `${OAUTH_PATHS.authServer}/mcp` ||
      path === `${OAUTH_PATHS.openid}/mcp`
    ) {
      if (method !== 'GET') return sendError(res, 405, 'Method not allowed', { allow: 'GET' });
      return sendJson(res, { status: 200, body: oauth.authServerMetadata(base) });
    }

    // ---- OAuth endpoints
    if (path === OAUTH_PATHS.register) {
      if (method !== 'POST') return sendError(res, 405, 'Method not allowed', { allow: 'POST' });
      if (limited('register', ip)) return;
      let body: unknown;
      try {
        body = await readJsonBody(req, 64 * 1024);
      } catch (e) {
        if (e instanceof HttpError)
          return sendJson(res, {
            status: 400,
            body: { error: 'invalid_client_metadata', error_description: e.message },
          });
        throw e;
      }
      const out = oauth.register(body);
      oauth.audit({
        event: 'register',
        ok: out.status === 201,
        ip,
        clientId: (out.body.client_id as string) ?? null,
        clientName: (out.body.client_name as string) ?? null,
      });
      return sendJson(res, out);
    }
    if (path === OAUTH_PATHS.authorize) {
      if (method !== 'GET') return sendError(res, 405, 'Method not allowed', { allow: 'GET' });
      if (limited('authorize', ip)) return;
      const out = await oauth.authorize(url.searchParams, base);
      oauth.audit({
        event: 'authorize',
        ok: out.kind === 'wait',
        ip,
        clientId: url.searchParams.get('client_id'),
        detail: out.kind === 'error_page' ? out.message : out.kind,
      });
      return sendAuthorize(res, out, base);
    }
    if (path === OAUTH_PATHS.authorizeWait) {
      if (method !== 'GET') return sendError(res, 405, 'Method not allowed', { allow: 'GET' });
      return sendAuthorize(res, oauth.pollAuthorize(url.searchParams.get('request') ?? ''), base);
    }
    if (path === OAUTH_PATHS.token || path === OAUTH_PATHS.revoke) {
      if (method !== 'POST') return sendError(res, 405, 'Method not allowed', { allow: 'POST' });
      if (limited('token', ip)) return;
      const form = await readForm(req, 64 * 1024);
      const out =
        path === OAUTH_PATHS.token
          ? await oauth.token(form, req.headers.authorization, base)
          : await oauth.revoke(form, req.headers.authorization);
      if (out.status !== 200)
        oauth.audit({
          event: path === OAUTH_PATHS.token ? 'token' : 'revoke',
          ok: false,
          ip,
          clientId: form.get('client_id'),
          detail: String(out.body.error ?? out.status),
        });
      return sendJson(res, out);
    }

    // ---- MCP
    if (path !== '/mcp') return sendError(res, 404, 'Not found');
    const scopeList = (oauth.protectedResourceMetadata(base).scopes_supported as string[]).join(' ');
    const challenge = (error?: string) =>
      `Bearer resource_metadata="${prmUrl}"${error ? `, error="${error}"` : ''}, scope="${scopeList}"`;
    const presented = parseBearer(req.headers.authorization);
    const access = presented
      ? (oauth.verifyAccess(presented, resource) ?? opts.extraBearer?.(presented, { ip }) ?? null)
      : null;
    if (!access) {
      if (presented)
        oauth.audit({ event: 'mcp_unauthorized', ok: false, ip, detail: 'invalid or expired token' });
      return sendError(res, 401, 'Unauthorized: sign in with OAuth', {
        'www-authenticate': challenge(presented ? 'invalid_token' : undefined),
      });
    }
    if (method !== 'POST') return sendError(res, 405, 'Method not allowed', { allow: 'POST' });
    if (limited('mcp', access.tokenId)) return;

    const body = await readJsonBody(req, maxBody);
    const allowed = opts.toolsForScopes(access.scopes);
    const info = rpcInfo(body);
    if (info.tool && !allowed.has(info.tool) && opts.toolsForScopes(scopeList.split(' ')).has(info.tool)) {
      // A tool enabled for remote but outside this token's scopes: step-up authorization (MCP spec).
      oauth.audit({
        event: 'tools/call',
        tool: info.tool,
        ok: false,
        detail: 'insufficient_scope',
        clientId: access.clientId,
        clientName: access.clientName,
        ip,
      });
      return sendError(res, 403, 'Forbidden: insufficient scope', {
        'www-authenticate': `Bearer error="insufficient_scope", scope="${scopeList}", resource_metadata="${prmUrl}"`,
      });
    }

    const audited: RunCommand = async (name, input, ctx) => {
      const caller = { connection: 'remote' as const, clientName: access.clientName, scopes: access.scopes };
      const result = await opts.runCommand(name, input, { ...ctx, caller });
      const ok = !!result && (result as { ok?: unknown }).ok === true;
      const pending = ok && (result as { data?: { status?: unknown } }).data?.status === 'pending_approval';
      oauth.audit({
        event: 'tools/call',
        tool: name,
        ok,
        detail: ok
          ? pending
            ? 'pending_approval'
            : null
          : ((result as { error?: { code?: string } }).error?.code ?? 'error'),
        batchId: ctx.batchId,
        clientId: access.clientId,
        clientName: access.clientName,
        ip,
      });
      return result;
    };
    if (info.method && info.method !== 'tools/call' && info.method !== 'notifications/initialized')
      oauth.audit({
        event: info.method,
        ok: true,
        clientId: access.clientId,
        clientName: access.clientName,
        ip,
      });
    await protocol.handle(req, res, body, allowed, audited);
  }

  function sendAuthorize(
    res: ServerResponse,
    out: Awaited<ReturnType<OAuthService['authorize']>>,
    base: string,
  ): void {
    if (out.kind === 'error_page') return sendHtml(res, out.status, errorPage(out.message));
    if (out.kind === 'redirect') {
      res.writeHead(302, {
        location: out.location,
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
      });
      res.end();
      return;
    }
    const refreshUrl = `${base}${OAUTH_PATHS.authorizeWait}?request=${encodeURIComponent(out.requestId)}`;
    sendHtml(res, 200, waitPage({ clientName: out.clientName, displayCode: out.displayCode, refreshUrl }));
  }

  const http: HttpServer = createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      if (err instanceof HttpError) return sendError(res, err.status, err.message);
      logger.error('MCP remote: request failed', { error: errText(err) });
      sendError(res, 500, 'Internal server error');
    });
  });
  http.requestTimeout = 60_000;
  http.headersTimeout = 15_000;

  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(opts.port, '127.0.0.1', () => {
      http.off('error', reject);
      resolve();
    });
  });
  http.on('error', (err) => logger.error('MCP remote: HTTP server error', { error: errText(err) }));
  const address = http.address();
  const port = typeof address === 'object' && address ? address.port : opts.port;

  let stopping: Promise<void> | null = null;
  return {
    port,
    stop() {
      stopping ??= (async () => {
        const closed = new Promise<void>((resolve) => http.close(() => resolve()));
        await protocol.closeAll();
        http.closeAllConnections();
        await closed;
      })();
      return stopping;
    },
  };
}
