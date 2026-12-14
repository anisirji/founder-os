/**
 * OAuth 2.0 for installed apps: loopback redirect (127.0.0.1, random port) + PKCE (S256) + state.
 * https://developers.google.com/identity/protocols/oauth2/native-app
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { CodeChallengeMethod, OAuth2Client, type OAuth2ClientOptions } from 'google-auth-library';
import {
  ConnectCancelledError,
  ConnectTimeoutError,
  NotConfiguredError,
  NotConnectedError,
  errorMessage,
} from './errors.js';
import { REQUIRED_SCOPES } from './scopes.js';
import type { GoogleCalendarDeps, OAuthClientCredentials } from './types.js';

export const DEFAULT_REFRESH_TOKEN_KEY = 'google.refreshToken';

export interface ConnectOptions {
  /** Give up waiting for the browser after this long. Default 5 minutes. */
  timeoutMs?: number;
  /** Abort the flow (e.g. user pressed Cancel in Settings). */
  signal?: AbortSignal;
}

export interface ConnectResult {
  grantedScopes: string[];
  /** Scopes the owner unticked on Google's granular consent screen. Non-empty means some features will not work. */
  missingScopes: string[];
}

type AuthDeps = Pick<GoogleCalendarDeps, 'secrets' | 'getClientCredentials' | 'openExternal' | 'logger'>;

const PAGE = (title: string, body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>` +
  `<style>body{font:15px -apple-system,system-ui,sans-serif;background:#16130f;color:#eee;display:grid;place-items:center;height:100vh;margin:0}</style>` +
  `</head><body><div><h2>${title}</h2><p>${body}</p></div></body></html>`;

export class GoogleAuth {
  private client: OAuth2Client | null = null;
  private clientKey = '';
  private readonly tokenKey: string;
  private readonly endpoints: OAuth2ClientOptions['endpoints'];

  constructor(
    private readonly deps: AuthDeps,
    opts: { refreshTokenKey?: string; endpoints?: OAuth2ClientOptions['endpoints'] } = {},
  ) {
    this.tokenKey = opts.refreshTokenKey ?? DEFAULT_REFRESH_TOKEN_KEY;
    this.endpoints = opts.endpoints;
  }

  private newClient(o: OAuth2ClientOptions): OAuth2Client {
    return new OAuth2Client({ ...o, ...(this.endpoints ? { endpoints: this.endpoints } : {}) });
  }

  private async credentials(): Promise<OAuthClientCredentials> {
    const c = await this.deps.getClientCredentials();
    if (!c || !c.clientId.trim() || !c.clientSecret.trim()) throw new NotConfiguredError();
    return { clientId: c.clientId.trim(), clientSecret: c.clientSecret.trim() };
  }

  async isConnected(): Promise<boolean> {
    return !!(await this.deps.secrets.get(this.tokenKey));
  }

  /**
   * Authorized client for API calls. Access tokens are refreshed automatically by google-auth-library; a rotated
   * refresh token is persisted.
   */
  async getClient(): Promise<OAuth2Client> {
    const creds = await this.credentials();
    const refreshToken = await this.deps.secrets.get(this.tokenKey);
    if (!refreshToken) throw new NotConnectedError();
    const key = `${creds.clientId}\u0000${creds.clientSecret}\u0000${refreshToken}`;
    if (this.client && this.clientKey === key) return this.client;

    const client = this.newClient({ clientId: creds.clientId, clientSecret: creds.clientSecret });
    client.setCredentials({ refresh_token: refreshToken });
    client.on('tokens', (t) => {
      if (t.refresh_token && t.refresh_token !== refreshToken) {
        void Promise.resolve(this.deps.secrets.set(this.tokenKey, t.refresh_token)).catch((e: unknown) =>
          this.deps.logger.error('gcal: failed to persist rotated refresh token', { error: errorMessage(e) }),
        );
      }
    });
    this.client = client;
    this.clientKey = key;
    return client;
  }

  /** Runs the full browser flow and stores the refresh token. */
  async connect(opts: ConnectOptions = {}): Promise<ConnectResult> {
    const creds = await this.credentials();
    const timeoutMs = opts.timeoutMs ?? 5 * 60_000;
    const state = randomBytes(24).toString('base64url');

    const { server, port, waitForCode } = await startLoopbackServer(state);
    const redirectUri = `http://127.0.0.1:${port}`;
    const oauth = this.newClient({ clientId: creds.clientId, clientSecret: creds.clientSecret, redirectUri });

    let timer: NodeJS.Timeout | undefined;
    let onAbort: (() => void) | undefined;
    try {
      const { codeVerifier, codeChallenge } = await oauth.generateCodeVerifierAsync();
      const authUrl = oauth.generateAuthUrl({
        access_type: 'offline',
        prompt: 'consent', // guarantees a refresh_token on every connect
        scope: [...REQUIRED_SCOPES],
        include_granted_scopes: false,
        state,
        code_challenge_method: CodeChallengeMethod.S256,
        code_challenge: codeChallenge ?? '',
      });

      const guards = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new ConnectTimeoutError('Timed out waiting for Google sign-in')),
          timeoutMs,
        );
        if (opts.signal) {
          if (opts.signal.aborted) reject(new ConnectCancelledError('Sign-in cancelled'));
          onAbort = () => reject(new ConnectCancelledError('Sign-in cancelled'));
          opts.signal.addEventListener('abort', onAbort, { once: true });
        }
      });

      await this.deps.openExternal(authUrl);
      this.deps.logger.info('gcal: opened browser for Google sign-in', { redirectUri });
      const code = await Promise.race([waitForCode, guards]);

      const { tokens } = await oauth.getToken({ code, codeVerifier, redirect_uri: redirectUri });
      if (!tokens.refresh_token) {
        throw new Error(
          'Google did not return a refresh token. Remove Founder OS access at myaccount.google.com and retry.',
        );
      }
      const grantedScopes = (tokens.scope ?? '').split(/\s+/).filter(Boolean);
      const missingScopes = tokens.scope ? REQUIRED_SCOPES.filter((s) => !grantedScopes.includes(s)) : [];

      await this.deps.secrets.set(this.tokenKey, tokens.refresh_token);
      this.client = null;
      if (missingScopes.length)
        this.deps.logger.warn('gcal: connected with missing scopes', { missingScopes });
      else this.deps.logger.info('gcal: connected');
      return { grantedScopes, missingScopes };
    } finally {
      if (timer) clearTimeout(timer);
      if (onAbort) opts.signal?.removeEventListener('abort', onAbort);
      server.closeAllConnections?.();
      server.close();
    }
  }

  /** Revokes the grant at Google (best effort) and forgets the refresh token locally. */
  async disconnect(): Promise<{ revoked: boolean }> {
    const token = await this.deps.secrets.get(this.tokenKey);
    let revoked = false;
    if (token) {
      try {
        const creds = await this.credentials().catch(() => null);
        const c = this.newClient(creds ? { clientId: creds.clientId, clientSecret: creds.clientSecret } : {});
        await c.revokeToken(token);
        revoked = true;
      } catch (e) {
        this.deps.logger.warn('gcal: token revoke failed (forgetting locally anyway)', {
          error: errorMessage(e),
        });
      }
    }
    await this.deps.secrets.delete(this.tokenKey);
    this.client = null;
    this.clientKey = '';
    return { revoked };
  }
}

/** Starts a one-shot HTTP server on 127.0.0.1:<random>. Resolves `waitForCode` with the auth code. */
export async function startLoopbackServer(expectedState: string) {
  let resolveCode!: (code: string) => void;
  let rejectCode!: (e: Error) => void;
  const waitForCode = new Promise<string>((res, rej) => {
    resolveCode = res;
    rejectCode = rej;
  });
  // Avoid unhandled-rejection noise if the race is decided elsewhere first.
  waitForCode.catch(() => undefined);

  let done = false;
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const code = url.searchParams.get('code');
    const error = url.searchParams.get('error');
    const state = url.searchParams.get('state');
    if (done || (!code && !error)) {
      res.writeHead(404).end(); // favicon etc.
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Connection', 'close');
    if (state !== expectedState) {
      res.writeHead(400).end(PAGE('Sign-in failed', 'State mismatch. Please try again from Founder OS.'));
      done = true;
      rejectCode(new Error('OAuth state mismatch'));
      return;
    }
    done = true;
    if (error) {
      res.writeHead(200).end(PAGE('Sign-in cancelled', 'You can close this tab and return to Founder OS.'));
      rejectCode(
        error === 'access_denied'
          ? new ConnectCancelledError('Access was denied on the Google consent screen')
          : new Error(`Google sign-in error: ${error}`),
      );
      return;
    }
    res
      .writeHead(200)
      .end(PAGE('Founder OS is connected', 'You can close this tab and return to Founder OS.'));
    resolveCode(code!);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  return { server, port, waitForCode };
}
