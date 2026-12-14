import { afterEach, describe, expect, it, vi } from 'vitest';
import { OAuth2Client } from 'google-auth-library';
import { ConnectCancelledError, NotConfiguredError } from '@core/calendar/errors.js';
import { GoogleAuth } from '@core/calendar/oauth.js';
import { REQUIRED_SCOPES } from '@core/calendar/scopes.js';
import { MemorySecrets, silentLogger } from './fakes.js';

afterEach(() => vi.restoreAllMocks());

function makeAuth(onOpen: (url: URL) => void | Promise<void>) {
  const secrets = new MemorySecrets();
  const auth = new GoogleAuth({
    secrets,
    getClientCredentials: () => ({ clientId: 'cid.apps.googleusercontent.com', clientSecret: 'shh' }),
    openExternal: (u) => {
      void onOpen(new URL(u));
    },
    logger: silentLogger,
  });
  return { auth, secrets };
}

const hit = (authUrl: URL, query: Record<string, string>) => {
  const redirect = new URL(authUrl.searchParams.get('redirect_uri')!);
  for (const [k, v] of Object.entries(query)) redirect.searchParams.set(k, v);
  return fetch(redirect);
};

describe('OAuth loopback + PKCE', () => {
  it('opens the consent URL, receives the code on 127.0.0.1 and stores the refresh token', async () => {
    const getToken = vi.spyOn(OAuth2Client.prototype, 'getToken').mockImplementation((async () => ({
      tokens: { refresh_token: 'rt-1', access_token: 'at', scope: REQUIRED_SCOPES.join(' ') },
      res: null,
    })) as never);
    let seen!: URL;
    let page = '';
    const { auth, secrets } = makeAuth(async (u) => {
      seen = u;
      const res = await hit(u, { code: 'the-code', state: u.searchParams.get('state')! });
      page = await res.text();
    });

    const r = await auth.connect({ timeoutMs: 5_000 });
    expect(r.missingScopes).toEqual([]);
    expect(secrets.m.get('google.refreshToken')).toBe('rt-1');
    expect(await auth.isConnected()).toBe(true);

    const q = seen.searchParams;
    expect(seen.origin + seen.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(q.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(q.get('access_type')).toBe('offline');
    expect(q.get('prompt')).toBe('consent');
    expect(q.get('scope')!.split(' ').sort()).toEqual([...REQUIRED_SCOPES].sort());

    const opts = getToken.mock.calls[0]![0] as unknown as {
      code: string;
      codeVerifier: string;
      redirect_uri: string;
    };
    expect(opts.code).toBe('the-code');
    expect(opts.codeVerifier.length).toBeGreaterThanOrEqual(43);
    expect(opts.redirect_uri).toBe(q.get('redirect_uri'));
    await vi.waitFor(() => expect(page).toContain('Founder OS is connected'));
  });

  it('reports scopes unticked on the granular consent screen', async () => {
    vi.spyOn(OAuth2Client.prototype, 'getToken').mockImplementation((async () => ({
      tokens: { refresh_token: 'rt', scope: REQUIRED_SCOPES[0] },
      res: null,
    })) as never);
    const { auth } = makeAuth((u) => void hit(u, { code: 'c', state: u.searchParams.get('state')! }));
    const r = await auth.connect();
    expect(r.missingScopes).toEqual(REQUIRED_SCOPES.slice(1));
  });

  it('rejects a callback with the wrong state', async () => {
    const getToken = vi.spyOn(OAuth2Client.prototype, 'getToken');
    const { auth, secrets } = makeAuth((u) => void hit(u, { code: 'c', state: 'forged' }));
    await expect(auth.connect()).rejects.toThrow('state mismatch');
    expect(getToken).not.toHaveBeenCalled();
    expect(secrets.m.size).toBe(0);
  });

  it('access_denied -> ConnectCancelledError', async () => {
    const { auth } = makeAuth(
      (u) => void hit(u, { error: 'access_denied', state: u.searchParams.get('state')! }),
    );
    await expect(auth.connect()).rejects.toBeInstanceOf(ConnectCancelledError);
  });

  it('can be aborted and times out', async () => {
    const ac = new AbortController();
    const a = makeAuth(() => ac.abort()).auth;
    await expect(a.connect({ signal: ac.signal })).rejects.toBeInstanceOf(ConnectCancelledError);
    const b = makeAuth(() => {}).auth;
    await expect(b.connect({ timeoutMs: 50 })).rejects.toThrow('Timed out');
  });

  it('requires client credentials', async () => {
    const auth = new GoogleAuth({
      secrets: new MemorySecrets(),
      getClientCredentials: () => null,
      openExternal: () => {},
      logger: silentLogger,
    });
    await expect(auth.connect()).rejects.toBeInstanceOf(NotConfiguredError);
  });

  it('disconnect revokes and forgets the token, even when revoke fails', async () => {
    const revoke = vi
      .spyOn(OAuth2Client.prototype, 'revokeToken')
      .mockRejectedValue(new Error('offline') as never);
    const { auth, secrets } = makeAuth(() => {});
    secrets.m.set('google.refreshToken', 'rt');
    expect(await auth.disconnect()).toEqual({ revoked: false });
    expect(revoke).toHaveBeenCalledWith('rt');
    expect(await auth.isConnected()).toBe(false);
  });
});
