/**
 * HTTP side of the web version (DECISIONS §34–35). One handler serves both entry points:
 * - the remote listener (Cloudflare tunnel → 127.0.0.1:7458, `https://os.example.com`) through the remote hook, and
 * - the optional local listener (`http://localhost:<port>`, off by default).
 *
 * Routes: `/` app (passkey session required, else the sign-in page in place), `/login`, static assets, `/healthz`,
 * `/auth/*` (passkey sign-in, pairing, remembered browsers without a passkey, logout; rate limited), `/api/run` (POST {name,input} → CommandResult, actor
 * `user`), `/api/events` (SSE), `/api/file` (download an export/backup). MCP, OAuth and `/.well-known/*` paths are
 * never handled here (they keep their own auth) — the handler returns false and the MCP listener answers them.
 *
 * Lock 1 (Cloudflare Access) is checked for every non-exempt request that comes through the tunnel when
 * configured; lock 2 (passkey session) for the app and the API. `/api/*` and POST `/auth/*` need the CSRF header
 * and a same-origin request.
 *
 * Over the tunnel every request that reaches the Mac costs a long round trip, so the HTML pages inline what they
 * would fetch next (sign-in status, the app's first preferences; see ./pages.ts) and bundles go out compressed.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { basename, isAbsolute, join, relative } from 'node:path';
import type { CommandResult } from '@shared/result';
import type { CommandBus } from '../bus/bus';
import { HttpError, readJsonBody } from '../mcp/server';
import { RateLimiter, type RateRule } from '../mcp/remote/rateLimit';
import { ACCESS_HEADER, accessConfigured, type AccessConfig, type AccessVerifier } from './access';
import type { WebAuditLog } from './audit';
import { runInWebContext } from './context';
import { parseCookies, serializeCookie } from './cookies';
import { checkCsrf, checkSameOrigin } from './csrf';
import { createWebPages, type WebAuthStatus } from './pages';
import type { PairingCodes, PairingSource } from './pairing';
import { DEVICE_IDLE_MS, PASSWORD_MAX, PASSWORD_MIN, PasskeyError, type PasskeyService } from './passkeys';
import { webBlockReason } from './policy';
import { SESSION_COOKIE, type WebSessionStore } from './sessions';
import type { EventStreams } from './sse';
import { resolveStatic, securityHeaders, sendHtml, sendStatic } from './static';
import { decodeWire, encodeWire, WireError } from './wire';
import type { WebPasskeyRow, WebSessionRow } from '../db/tables/web';

/** Where a request arrived. */
export interface WebSite {
  /** exact browser origin, e.g. https://os.example.com or http://localhost:7460 */
  origin: string;
  /** WebAuthn relying party ID (the hostname, or a registrable parent of it) */
  rpId: string;
  /** https (tunnel) → HSTS */
  secure: boolean;
  /** came through the Cloudflare tunnel → Cloudflare Access applies when configured */
  viaTunnel: boolean;
}

export interface WebHandlerDeps {
  bus: Pick<CommandBus, 'runRaw' | 'get'>;
  rendererDir: string;
  sessions: WebSessionStore;
  passkeys: PasskeyService;
  pairing: PairingCodes;
  access: AccessVerifier;
  audit: WebAuditLog;
  streams: EventStreams;
  accessConfig(): AccessConfig;
  /** data folder: downloads are limited to its exports/ and backups/ */
  userData(): string | null;
  /** sign-in state changed (Settings refreshes) */
  onChange?(): void;
  /** desktop notification (new device added) */
  notify?(title: string, body: string): void;
  now?: () => number;
  rateRules?: Record<string, RateRule>;
  maxBodyBytes?: number;
  /** /api/run: send headers and a keep-alive space after this long without a result (default 15 s) */
  keepAliveMs?: number;
}

export const DEFAULT_WEB_RATE_RULES: Record<string, RateRule> = {
  /** every request, per client IP (the app loads ~20 assets and many queries) */
  ip: { limit: 1200, windowMs: 60_000 },
  /** /auth/* per IP */
  auth: { limit: 40, windowMs: 60_000 },
  /** pairing-code tries per IP */
  pair: { limit: 10, windowMs: 600_000 },
  /** /api/* per session */
  api: { limit: 900, windowMs: 60_000 },
  /** one "access denied" audit row per IP per minute (flood guard) */
  denied_audit: { limit: 1, windowMs: 60_000 },
};

/** Paths with their own auth that the web layer never touches (and Cloudflare Access must bypass). */
export function isExemptPath(path: string): boolean {
  return (
    path === '/mcp' ||
    path.startsWith('/mcp/') ||
    path === '/oauth' ||
    path.startsWith('/oauth/') ||
    path.startsWith('/.well-known/')
  );
}

const GRANT_TTL_MS = 10 * 60_000;
/** read-only commands the app runs before its first screen: inlined into the app shell and sign-in responses */
export const BOOT_COMMANDS = ['get_preferences'] as const;
/** remembered browser (no passkey): HttpOnly secret that mints a new session when the old one ends */
export const DEVICE_COOKIE = '__Host-fos_device';
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const cookies = (req: IncomingMessage) => parseCookies(req.headers.cookie);

export type WebHandler = (req: IncomingMessage, res: ServerResponse, site: WebSite) => Promise<boolean>;

export function createWebHandler(d: WebHandlerDeps): WebHandler {
  const now = d.now ?? Date.now;
  const limiter = new RateLimiter(d.rateRules ?? DEFAULT_WEB_RATE_RULES, now);
  const maxBody = d.maxBodyBytes ?? 64 * 1024 * 1024;
  const keepAliveMs = d.keepAliveMs ?? 15_000;
  /** pairing grants: a consumed code lets that browser retry the passkey prompt for 10 minutes */
  const grants = new Map<string, { via: PairingSource; expiresAt: number }>();
  const pages = createWebPages(d.rendererDir);

  function json(
    res: ServerResponse,
    site: WebSite,
    status: number,
    body: unknown,
    headers: Record<string, string | string[]> = {},
  ) {
    if (res.headersSent) return void res.end();
    const text = JSON.stringify(body);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...securityHeaders(site.secure),
      ...headers,
    });
    res.end(text);
  }

  function redirect(res: ServerResponse, site: WebSite, to: string, headers: Record<string, string> = {}) {
    res.writeHead(302, {
      location: to,
      'cache-control': 'no-store',
      ...securityHeaders(site.secure),
      ...headers,
    });
    res.end();
  }

  function sessionCookie(token: string, maxAgeSec: number): string {
    return serializeCookie(SESSION_COOKIE, token, {
      maxAgeSec,
      httpOnly: true,
      secure: true,
      sameSite: 'Strict',
    });
  }
  const clearCookie = () => serializeCookie(SESSION_COOKIE, '', { maxAgeSec: 0 });
  const deviceCookie = (token: string) =>
    serializeCookie(DEVICE_COOKIE, token, {
      maxAgeSec: Math.floor(DEVICE_IDLE_MS / 1000),
      httpOnly: true,
      secure: true,
      sameSite: 'Strict',
    });
  const clearDeviceCookie = () => serializeCookie(DEVICE_COOKIE, '', { maxAgeSec: 0 });

  function clientIp(req: IncomingMessage, site: WebSite): string {
    if (site.viaTunnel) {
      const cf = one(req.headers['cf-connecting-ip']);
      if (cf) return cf;
    }
    return req.socket.remoteAddress ?? 'unknown';
  }

  function sweepGrants() {
    const t = now();
    for (const [k, g] of grants) if (g.expiresAt <= t) grants.delete(k);
  }

  async function body(req: IncomingMessage, limit = 64 * 1024): Promise<Record<string, unknown>> {
    const b = await readJsonBody(req, limit);
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(400, 'Expected a JSON object');
    return b as Record<string, unknown>;
  }

  /** Allowed download: an existing file inside <userData>/exports or <userData>/backups. */
  function downloadable(path: string): string | null {
    const root = d.userData();
    if (!root || !isAbsolute(path) || !existsSync(path)) return null;
    let real: string;
    try {
      real = realpathSync(path);
    } catch {
      return null;
    }
    for (const dir of ['exports', 'backups']) {
      const base = join(root, dir);
      if (!existsSync(base)) continue;
      const rel = relative(realpathSync(base), real);
      if (rel && !rel.startsWith('..') && !isAbsolute(rel)) return real;
    }
    return null;
  }

  function authStatus(
    site: WebSite,
    session: WebSessionRow | null,
    accessEmail: string | null,
    browser: WebPasskeyRow | null,
  ): WebAuthStatus {
    return {
      signedIn: !!session,
      passkeys: d.passkeys.listPasskeys(site.rpId).length,
      rpId: site.rpId,
      accessEmail,
      browser: browser ? { deviceName: browser.deviceName } : null,
    };
  }

  /** Results of BOOT_COMMANDS for this session (same policy as /api/run; reads only, never audited). */
  async function bootData(session: WebSessionRow): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    for (const name of BOOT_COMMANDS) {
      if (d.bus.get(name)?.mutates || webBlockReason(name, {})) continue;
      try {
        const r = await runInWebContext({ sessionId: session.id, passkeyId: session.passkeyId }, () =>
          d.bus.runRaw(name, {}, { actor: 'user' }),
        );
        if (r.ok) out[name] = encodeWire(r);
      } catch {
        /* the app asks for it itself */
      }
    }
    return out;
  }

  async function startSession(
    req: IncomingMessage,
    res: ServerResponse,
    site: WebSite,
    passkeyId: string,
    ip: string,
    accessEmail: string | null,
    extra: Record<string, unknown>,
    moreCookies: string[] = [],
  ) {
    const { token, row } = d.sessions.create({
      passkeyId,
      rpId: site.rpId,
      userAgent: one(req.headers['user-agent']) ?? null,
      ip,
      accessEmail,
    });
    // the sign-in page starts the app in place (src/ui/web/login/enter.ts) with this instead of reloading
    const boot = await bootData(row);
    json(
      res,
      site,
      200,
      { ok: true, ...extra, boot },
      { 'set-cookie': [sessionCookie(token, d.sessions.cookieMaxAge(row)), ...moreCookies] },
    );
    d.onChange?.();
    return row;
  }

  /** A pairing code from the Mac → a 10-minute grant for this browser; null when the response was already sent. */
  function consumeCode(
    res: ServerResponse,
    site: WebSite,
    b: Record<string, unknown>,
    ip: string,
    accessEmail: string | null,
  ): { via: PairingSource; grant: string } | null {
    const pw = limiter.take('pair', ip);
    if (pw) {
      json(
        res,
        site,
        429,
        { error: 'Too many pairing attempts. Wait a few minutes.' },
        { 'retry-after': String(pw) },
      );
      return null;
    }
    const r = d.pairing.consume(typeof b.code === 'string' ? b.code : '');
    if (!r.ok) {
      d.audit.write({ event: 'pair_failed', ok: false, detail: r.reason, ip, email: accessEmail });
      d.onChange?.();
      const msg = {
        no_code: 'No pairing code is active. Create one in Founder OS on your Mac (Settings → Web access).',
        expired: 'That pairing code expired. Create a new one on your Mac.',
        wrong_code: 'That code is not right. Check the code shown on your Mac.',
        too_many_attempts: 'Too many wrong codes; that code no longer works. Create a new one on your Mac.',
      }[r.reason];
      json(res, site, 403, { error: msg, reason: r.reason });
      return null;
    }
    const grant = randomBytes(18).toString('base64url');
    grants.set(grant, { via: r.source, expiresAt: now() + GRANT_TTL_MS });
    d.audit.write({ event: 'pair_code', ok: true, detail: `accepted (${r.source})`, ip, email: accessEmail });
    d.onChange?.();
    return { via: r.source, grant };
  }

  async function handleAuth(
    req: IncomingMessage,
    res: ServerResponse,
    site: WebSite,
    path: string,
    ip: string,
    session: WebSessionRow | null,
    accessEmail: string | null,
    browser: WebPasskeyRow | null,
  ): Promise<void> {
    const wait = limiter.take('auth', ip);
    if (wait) {
      d.audit.write({ event: 'rate_limited', ok: false, detail: path, ip });
      return json(
        res,
        site,
        429,
        { error: 'Too many attempts. Wait a minute and try again.' },
        { 'retry-after': String(wait) },
      );
    }
    const method = req.method ?? 'GET';
    if (path === '/auth/status') {
      if (method !== 'GET') return json(res, site, 405, { error: 'Method not allowed' });
      return json(res, site, 200, authStatus(site, session, accessEmail, browser));
    }
    if (method !== 'POST') return json(res, site, 405, { error: 'Method not allowed' });
    const csrf = checkCsrf(req, site.origin);
    if (csrf) {
      d.audit.write({ event: 'denied', ok: false, detail: `${path}: ${csrf}`, ip });
      return json(res, site, 403, { error: 'Forbidden' });
    }

    if (path === '/auth/logout') {
      if (session) {
        d.sessions.revoke(session.id);
        d.streams.close(session.id);
        d.audit.write({ event: 'logout', ok: true, sessionId: session.id, passkeyId: session.passkeyId, ip });
        d.onChange?.();
      }
      return json(res, site, 200, { ok: true }, { 'set-cookie': clearCookie() });
    }

    if (path === '/auth/device/forget') {
      // "forget this browser" on the sign-in page: revoke it, its sessions and the cookie
      if (browser) {
        d.passkeys.revoke(browser.id);
        d.sessions.revokeForPasskey(browser.id);
        d.audit.write({ event: 'passkey_revoked', ok: true, passkeyId: browser.id, detail: 'forgotten', ip });
        d.onChange?.();
      }
      return json(res, site, 200, { ok: true }, { 'set-cookie': [clearCookie(), clearDeviceCookie()] });
    }

    if (path === '/auth/device/unlock') {
      const b = await body(req);
      if (!browser)
        return json(
          res,
          site,
          403,
          {
            error: 'This browser is not remembered any more. Pair it again with a code from your Mac.',
            reason: 'not_remembered',
          },
          { 'set-cookie': clearDeviceCookie() },
        );
      const r = d.passkeys.unlockRememberedBrowser(browser, typeof b.password === 'string' ? b.password : '');
      if (!r.ok) {
        d.audit.write({
          event: 'login',
          ok: false,
          passkeyId: browser.id,
          detail: r.locked ? 'wrong password, browser locked out' : 'wrong password',
          ip,
          email: accessEmail,
        });
        d.onChange?.();
        if (r.locked) {
          d.sessions.revokeForPasskey(browser.id);
          d.notify?.(
            'Founder OS: web browser locked out',
            `"${browser.deviceName}" had too many wrong passwords. Pair it again to use it.`,
          );
          return json(
            res,
            site,
            403,
            {
              error: 'Too many wrong passwords. Pair this browser again with a code from your Mac.',
              reason: 'locked',
            },
            { 'set-cookie': clearDeviceCookie() },
          );
        }
        return json(res, site, 401, {
          error: `Wrong password. ${r.attemptsLeft} ${r.attemptsLeft === 1 ? 'try' : 'tries'} left.`,
          attemptsLeft: r.attemptsLeft,
        });
      }
      const dt = cookies(req)[DEVICE_COOKIE]!;
      const s = await startSession(req, res, site, browser.id, ip, accessEmail, {}, [deviceCookie(dt)]);
      d.audit.write({
        event: 'login',
        ok: true,
        sessionId: s.id,
        passkeyId: browser.id,
        ip,
        email: accessEmail,
        detail: 'remembered browser + password',
      });
      return;
    }

    if (path === '/auth/device/trust') {
      // no passkey on this device: remember the browser instead, with the same pairing code from the Mac
      const b = await body(req);
      const deviceName =
        typeof b.deviceName === 'string' && b.deviceName.trim()
          ? b.deviceName.trim().slice(0, 80)
          : 'Browser';
      const password = typeof b.password === 'string' ? b.password : '';
      if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX)
        return json(res, site, 400, {
          error: `Choose a password of ${PASSWORD_MIN} to ${PASSWORD_MAX} characters for this browser.`,
        });
      sweepGrants();
      let via: PairingSource;
      if (session) via = 'session';
      else if (typeof b.grant === 'string' && grants.has(b.grant)) {
        via = grants.get(b.grant)!.via;
        grants.delete(b.grant);
      } else {
        const g = consumeCode(res, site, b, ip, accessEmail);
        if (!g) return;
        via = g.via;
        grants.delete(g.grant);
      }
      const { token: dt, row: pk } = d.passkeys.createRememberedBrowser({
        rpId: site.rpId,
        deviceName,
        via,
        password,
      });
      d.audit.write({
        event: 'register',
        ok: true,
        passkeyId: pk.id,
        detail: `${pk.deviceName} (remembered browser, password)`,
        ip,
        email: accessEmail,
      });
      d.notify?.(
        'Founder OS: new web device',
        `"${pk.deviceName}" can now open Founder OS on the web with its password (revoke in Settings → Web access).`,
      );
      if (session) {
        // a signed-in browser switching to "remember me": keep its session, add the device cookie
        d.onChange?.();
        return json(res, site, 200, { ok: true, passkeyId: pk.id }, { 'set-cookie': deviceCookie(dt) });
      }
      const s = await startSession(req, res, site, pk.id, ip, accessEmail, { passkeyId: pk.id }, [
        deviceCookie(dt),
      ]);
      d.audit.write({
        event: 'login',
        ok: true,
        sessionId: s.id,
        passkeyId: pk.id,
        ip,
        email: accessEmail,
        detail: 'remembered browser + password',
      });
      return;
    }

    if (path === '/auth/passkey/register/options') {
      const b = await body(req);
      const deviceName =
        typeof b.deviceName === 'string' && b.deviceName.trim()
          ? b.deviceName.trim().slice(0, 80)
          : 'Browser';
      sweepGrants();
      let via: PairingSource;
      let grant: string | null = null;
      if (session) via = 'session';
      else if (typeof b.grant === 'string' && grants.has(b.grant)) {
        grant = b.grant;
        via = grants.get(b.grant)!.via;
      } else {
        const g = consumeCode(res, site, b, ip, accessEmail);
        if (!g) return;
        ({ via, grant } = g);
      }
      const { ceremonyId, options } = await d.passkeys.registrationOptions({
        rpId: site.rpId,
        origin: site.origin,
        deviceName,
        via,
      });
      return json(res, site, 200, { ceremonyId, options, grant });
    }

    if (path === '/auth/passkey/register/verify') {
      const b = await body(req);
      // a registration needs an active grant (pairing) or a signed-in session, re-checked here
      sweepGrants();
      const grant = typeof b.grant === 'string' ? b.grant : null;
      if (!session && !(grant && grants.has(grant)))
        return json(res, site, 403, { error: 'Pair this browser first (code from your Mac).' });
      try {
        const pk = await d.passkeys.verifyRegistration({ ceremonyId: b.ceremonyId, response: b.response });
        if (grant) grants.delete(grant);
        d.audit.write({
          event: 'register',
          ok: true,
          passkeyId: pk.id,
          detail: pk.deviceName,
          ip,
          email: accessEmail,
        });
        d.notify?.('Founder OS: new web device', `"${pk.deviceName}" can now open Founder OS on the web.`);
        if (session) {
          d.onChange?.();
          return json(res, site, 200, { ok: true, passkeyId: pk.id });
        }
        const s = await startSession(req, res, site, pk.id, ip, accessEmail, { passkeyId: pk.id });
        d.audit.write({
          event: 'login',
          ok: true,
          sessionId: s.id,
          passkeyId: pk.id,
          ip,
          email: accessEmail,
          detail: 'after registration',
        });
        return;
      } catch (e) {
        if (!(e instanceof PasskeyError)) throw e;
        d.audit.write({ event: 'register', ok: false, detail: e.message, ip, email: accessEmail });
        return json(res, site, 400, { error: e.message });
      }
    }

    if (path === '/auth/passkey/login/options') {
      if (!d.passkeys.listPasskeys(site.rpId).length)
        return json(res, site, 409, {
          error: 'No passkey yet. Pair this browser with a code from your Mac.',
        });
      const { ceremonyId, options } = await d.passkeys.authenticationOptions({
        rpId: site.rpId,
        origin: site.origin,
      });
      return json(res, site, 200, { ceremonyId, options });
    }

    if (path === '/auth/passkey/login/verify') {
      const b = await body(req);
      try {
        const pk = await d.passkeys.verifyAuthentication({ ceremonyId: b.ceremonyId, response: b.response });
        const s = await startSession(req, res, site, pk.id, ip, accessEmail, {});
        d.audit.write({
          event: 'login',
          ok: true,
          sessionId: s.id,
          passkeyId: pk.id,
          ip,
          email: accessEmail,
        });
        return;
      } catch (e) {
        if (!(e instanceof PasskeyError)) throw e;
        d.audit.write({ event: 'login', ok: false, detail: e.message, ip, email: accessEmail });
        return json(res, site, 401, { error: e.message });
      }
    }
    return json(res, site, 404, { error: 'Not found' });
  }

  async function handleApi(
    req: IncomingMessage,
    res: ServerResponse,
    site: WebSite,
    path: string,
    url: URL,
    ip: string,
    session: WebSessionRow | null,
    token: string | undefined,
    accessEmail: string | null,
  ): Promise<void> {
    if (!session || !token) return json(res, site, 401, { error: 'signed_out' });
    const wait = limiter.take('api', session.id);
    if (wait) return json(res, site, 429, { error: 'Too many requests' }, { 'retry-after': String(wait) });
    const method = req.method ?? 'GET';

    if (path === '/api/events') {
      if (method !== 'GET') return json(res, site, 405, { error: 'Method not allowed' });
      if (checkSameOrigin(req, site.origin)) return json(res, site, 403, { error: 'Forbidden' });
      d.streams.open(res, session.id, securityHeaders(site.secure));
      return;
    }

    if (path === '/api/file') {
      if (method !== 'GET') return json(res, site, 405, { error: 'Method not allowed' });
      if (checkSameOrigin(req, site.origin)) return json(res, site, 403, { error: 'Forbidden' });
      const file = downloadable(url.searchParams.get('path') ?? '');
      if (!file) return json(res, site, 404, { error: 'Only exports and backups can be downloaded' });
      d.audit.write({
        event: 'download',
        ok: true,
        detail: basename(file),
        sessionId: session.id,
        ip,
        email: accessEmail,
      });
      res.setHeader(
        'content-disposition',
        `attachment; filename="${basename(file).replace(/["\\\r\n]/g, '_')}"`,
      );
      sendStatic(res, file, { secure: site.secure });
      return;
    }

    if (path === '/api/session') {
      if (method !== 'GET') return json(res, site, 405, { error: 'Method not allowed' });
      const pk = d.passkeys.get(session.passkeyId);
      return json(res, site, 200, {
        sessionId: session.id,
        deviceName: pk?.deviceName ?? null,
        expiresAt: session.expiresAt,
      });
    }

    if (path !== '/api/run') return json(res, site, 404, { error: 'Not found' });
    if (method !== 'POST') return json(res, site, 405, { error: 'Method not allowed' });
    const csrf = checkCsrf(req, site.origin);
    if (csrf) {
      d.audit.write({ event: 'denied', ok: false, detail: `/api/run: ${csrf}`, sessionId: session.id, ip });
      return json(res, site, 403, { error: 'Forbidden' });
    }
    const b = await body(req, maxBody);
    const name = b.name;
    if (typeof name !== 'string' || !name)
      return json(res, site, 200, {
        ok: false,
        error: { code: 'validation_error', message: 'Command name must be a string' },
      });
    let input: unknown;
    try {
      input = decodeWire(b.input ?? {});
    } catch (e) {
      if (e instanceof WireError)
        return json(res, site, 200, { ok: false, error: { code: 'validation_error', message: e.message } });
      throw e;
    }
    const blocked = webBlockReason(name, input);
    if (blocked) {
      d.audit.write({
        event: 'denied',
        ok: false,
        command: name,
        detail: blocked,
        sessionId: session.id,
        ip,
        email: accessEmail,
      });
      return json(res, site, 200, { ok: false, error: { code: 'forbidden', message: blocked } });
    }
    const mutates = !!d.bus.get(name)?.mutates;
    const cookie = sessionCookie(token, d.sessions.cookieMaxAge(session));
    // A long command (a chat turn with tools) would hit Cloudflare's ~100 s origin timeout (524): after a while
    // without a result, send 200 + JSON headers and a space every so often; JSON.parse skips the leading whitespace.
    // From then on every outcome is a 200 result envelope (the status can no longer change).
    let early = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const keepAlive = () => {
      if (res.destroyed) return;
      if (!early) {
        early = true;
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          ...securityHeaders(site.secure),
          'set-cookie': cookie,
        });
      }
      res.write(' ');
      timer = setTimeout(keepAlive, keepAliveMs);
    };
    timer = setTimeout(keepAlive, keepAliveMs);
    let result: CommandResult<unknown>;
    try {
      result = await runInWebContext({ sessionId: session.id, passkeyId: session.passkeyId }, () =>
        d.bus.runRaw(name, input, { actor: 'user' }),
      );
    } catch (e) {
      if (!early) throw e;
      result = { ok: false, error: { code: 'internal', message: 'Internal server error' } };
    } finally {
      clearTimeout(timer);
    }
    if (mutates || !result.ok)
      d.audit.write({
        event: 'command',
        ok: result.ok,
        command: name,
        detail: result.ok ? null : result.error.code,
        batchId: result.ok ? (result.undoToken ?? null) : null,
        sessionId: session.id,
        passkeyId: session.passkeyId,
        ip,
        email: accessEmail,
      });
    if (early) return void res.end(JSON.stringify(encodeWire(result)));
    return json(res, site, 200, encodeWire(result), { 'set-cookie': cookie });
  }

  return async function handle(req, res, site) {
    const url = new URL(req.url ?? '/', site.origin);
    const raw = url.pathname;
    const path = raw.length > 1 ? raw.replace(/\/+$/, '') : raw;
    if (isExemptPath(path)) return false;
    const method = req.method ?? 'GET';
    const ip = clientIp(req, site);

    if (path === '/healthz') {
      json(res, site, 200, { ok: true, service: 'founder-os-web' });
      return true;
    }

    // ---- lock 1: Cloudflare Access (tunnel requests, when configured)
    let accessEmail: string | null = null;
    const cfg = d.accessConfig();
    if (site.viaTunnel && accessConfigured(cfg)) {
      const r = await d.access.verify(one(req.headers[ACCESS_HEADER]), cfg);
      if (!r.ok) {
        if (!limiter.take('denied_audit', ip))
          d.audit.write({ event: 'access_denied', ok: false, detail: r.reason, ip });
        d.onChange?.();
        json(res, site, 403, { error: 'Cloudflare Access sign-in required', detail: r.reason });
        return true;
      }
      accessEmail = r.email;
    }

    const wait = limiter.take('ip', ip);
    if (wait) {
      json(res, site, 429, { error: 'Too many requests' }, { 'retry-after': String(wait) });
      return true;
    }

    // ---- lock 2: passkey session
    const jar = cookies(req);
    const token = jar[SESSION_COOKIE];
    const session = d.sessions.verify(token, site.rpId);
    // remembered browser (no passkey): its cookie alone never signs in; /auth/device/unlock needs its password
    const browser = session ? null : d.passkeys.rememberedBrowser(jar[DEVICE_COOKIE], site.rpId);

    if (path.startsWith('/auth/')) {
      await handleAuth(req, res, site, path, ip, session, accessEmail, browser);
      return true;
    }
    if (path.startsWith('/api/')) {
      await handleApi(req, res, site, path, url, ip, session, token, accessEmail);
      return true;
    }
    if (method !== 'GET' && method !== 'HEAD') {
      json(res, site, 405, { error: 'Method not allowed' });
      return true;
    }
    const isApp = path === '/' || path === '/index.html';
    if (isApp && session) {
      const html = pages.app(await bootData(session));
      if (html === null) {
        json(res, site, 503, { error: 'The web UI is not built' });
        return true;
      }
      sendHtml(res, html, {
        secure: site.secure,
        method,
        headers: { 'set-cookie': sessionCookie(token ?? '', d.sessions.cookieMaxAge(session)) },
      });
      return true;
    }
    if (path === '/login' && session) {
      redirect(res, site, '/');
      return true;
    }
    if (isApp || path === '/login') {
      // signed out: the sign-in page right here (no redirect round trip), with its status inlined
      const html = pages.login(authStatus(site, session, accessEmail, browser));
      if (html === null) {
        json(res, site, 503, { error: 'The web UI is not built' });
        return true;
      }
      sendHtml(res, html, { secure: site.secure, method });
      return true;
    }
    // static files (bundles, icons, manifest, service worker, offline page) — never other HTML entries (recorder, …)
    if (!path.endsWith('.html') || path === '/offline.html') {
      const file = resolveStatic(d.rendererDir, path.slice(1));
      if (file) {
        sendStatic(res, file, {
          secure: site.secure,
          method,
          // the service worker script is checked for updates on every visit
          cache: path.startsWith('/assets/') ? 'immutable' : path === '/sw.js' ? 'no-store' : 'public',
          acceptEncoding: one(req.headers['accept-encoding']),
        });
        return true;
      }
    }
    json(res, site, 404, { error: 'Not found' });
    return true;
  };
}

/** Handler errors → HTTP status (used by both listeners). */
export function sendHandlerError(res: ServerResponse, err: unknown): void {
  const status = err instanceof HttpError ? err.status : 500;
  const message = err instanceof HttpError ? err.message : 'Internal server error';
  if (res.headersSent) return void res.end();
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify({ error: message }));
}
