import { afterEach, describe, expect, it } from 'vitest';
import { webSessions } from '@core/db/tables/web';
import { PairingCodes } from '@core/web/pairing';
import { PasskeyService } from '@core/web/passkeys';
import { hashToken, SESSION_IDLE_MS, SESSION_MAX_MS, WebSessionStore } from '@core/web/sessions';
import { parseCookies, serializeCookie } from '@core/web/cookies';
import { createTestEnv, type TestEnv } from '../../helpers/db';
import { SoftAuthenticator } from '../../helpers/softAuthenticator';

let env: TestEnv;
afterEach(() => env?.close());

async function passkey(e: TestEnv, rpId = 'os.example.com') {
  const svc = new PasskeyService(e.db);
  const origin = `https://${rpId}`;
  const reg = await svc.registrationOptions({ rpId, origin, deviceName: 'Phone', via: 'desktop' });
  return {
    svc,
    pk: await svc.verifyRegistration({
      ceremonyId: reg.ceremonyId,
      response: new SoftAuthenticator().register(reg.options, origin),
    }),
  };
}

describe('web sessions', () => {
  it('stores only a hash, rolls the 12 h expiry, caps at 30 days, and can be revoked', async () => {
    env = createTestEnv();
    const { svc, pk } = await passkey(env);
    let t = new Date('2026-12-14T09:00:00Z').getTime();
    const store = new WebSessionStore(env.db, () => new Date(t));
    const { token, row } = store.create({ passkeyId: pk.id, rpId: 'os.example.com', ip: '1.2.3.4' });
    const stored = env.db.select().from(webSessions).all();
    expect(stored[0]!.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(Date.parse(row.expiresAt) - t).toBe(SESSION_IDLE_MS);

    expect(store.verify(token, 'other.example.com')).toBeNull(); // bound to its RP
    expect(store.verify('nope', 'os.example.com')).toBeNull();
    t += SESSION_IDLE_MS - 60_000;
    const rolled = store.verify(token, 'os.example.com');
    expect(Date.parse(rolled!.expiresAt)).toBe(t + SESSION_IDLE_MS);
    // keep it busy for 31 days: still ends at the absolute cap
    const start = Date.parse(row.createdAt);
    for (let i = 0; i < 70; i += 1) {
      t += 11 * 3600_000;
      store.verify(token, 'os.example.com');
    }
    expect(t - start).toBeGreaterThan(SESSION_MAX_MS);
    expect(store.verify(token, 'os.example.com')).toBeNull();

    const second = store.create({ passkeyId: pk.id, rpId: 'os.example.com' });
    expect(store.listActive().map((s) => s.id)).toEqual([second.row.id]);
    expect(store.revoke(second.row.id)).toBe(true);
    expect(store.verify(second.token, 'os.example.com')).toBeNull();

    // removing the passkey ends its sessions
    const third = store.create({ passkeyId: pk.id, rpId: 'os.example.com' });
    svc.revoke(pk.id);
    expect(store.verify(third.token, 'os.example.com')).toBeNull();
  });

  it('serialises the session cookie as HttpOnly; Secure; SameSite=Strict and parses cookies', () => {
    const c = serializeCookie('__Host-fos_session', 'abc', { maxAgeSec: 60 });
    expect(c).toBe('__Host-fos_session=abc; Path=/; Max-Age=60; HttpOnly; Secure; SameSite=Strict');
    expect(parseCookies('a=1; __Host-fos_session=abc; b=%20x')).toEqual({
      a: '1',
      '__Host-fos_session': 'abc',
      b: ' x',
    });
  });
});

describe('pairing codes', () => {
  it('is single use, expires after 10 minutes and dies after 5 wrong tries', () => {
    let t = 0;
    const p = new PairingCodes(() => t);
    const { code } = p.create('desktop');
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(p.consume(code.toLowerCase().replace('-', ' '))).toEqual({ ok: true, source: 'desktop' });
    expect(p.consume(code)).toEqual({ ok: false, reason: 'no_code' });

    const second = p.create('session').code;
    t += 10 * 60_000;
    expect(p.consume(second)).toEqual({ ok: false, reason: 'expired' });

    const third = p.create('desktop').code;
    for (let i = 0; i < 4; i += 1)
      expect(p.consume('AAAA-AAAA')).toEqual({ ok: false, reason: 'wrong_code' });
    expect(p.consume('AAAA-AAAA')).toEqual({ ok: false, reason: 'too_many_attempts' });
    expect(p.consume(third)).toEqual({ ok: false, reason: 'no_code' });
  });
});
