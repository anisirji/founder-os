import { afterEach, describe, expect, it } from 'vitest';
import { PasskeyError, PasskeyService } from '@core/web/passkeys';
import { createTestEnv, type TestEnv } from '../../helpers/db';
import { SoftAuthenticator } from '../../helpers/softAuthenticator';

const ORIGIN = 'https://os.example.com';
const RP = 'os.example.com';

let env: TestEnv;
afterEach(() => env?.close());

describe('passkey ceremonies', () => {
  it('registers a passkey and signs in with it (counter advances)', async () => {
    env = createTestEnv();
    const svc = new PasskeyService(env.db);
    const auth = new SoftAuthenticator();
    const reg = await svc.registrationOptions({
      rpId: RP,
      origin: ORIGIN,
      deviceName: 'iPhone',
      via: 'desktop',
    });
    expect(reg.options.rp.id).toBe(RP);
    expect(reg.options.authenticatorSelection?.userVerification).toBe('required');
    const pk = await svc.verifyRegistration({
      ceremonyId: reg.ceremonyId,
      response: auth.register(reg.options, ORIGIN),
    });
    expect(pk).toMatchObject({ deviceName: 'iPhone', rpId: RP, addedVia: 'desktop' });
    expect(svc.list(RP)).toHaveLength(1);

    const login = await svc.authenticationOptions({ rpId: RP, origin: ORIGIN });
    expect(login.options.allowCredentials?.[0]?.id).toBe(pk.credentialId);
    const used = await svc.verifyAuthentication({
      ceremonyId: login.ceremonyId,
      response: auth.authenticate(login.options, ORIGIN),
    });
    expect(used.id).toBe(pk.id);
    expect(svc.get(pk.id)?.counter).toBe(1);
  });

  it('rejects a wrong origin, a reused ceremony and a revoked passkey', async () => {
    env = createTestEnv();
    const svc = new PasskeyService(env.db);
    const auth = new SoftAuthenticator();
    const reg = await svc.registrationOptions({
      rpId: RP,
      origin: ORIGIN,
      deviceName: 'Mac',
      via: 'session',
    });
    const bad = auth.register(reg.options, 'https://evil.example');
    await expect(
      svc.verifyRegistration({ ceremonyId: reg.ceremonyId, response: bad }),
    ).rejects.toBeInstanceOf(PasskeyError);
    // ceremony is single use
    await expect(
      svc.verifyRegistration({ ceremonyId: reg.ceremonyId, response: auth.register(reg.options, ORIGIN) }),
    ).rejects.toThrow(/expired/);

    const reg2 = await svc.registrationOptions({
      rpId: RP,
      origin: ORIGIN,
      deviceName: 'Mac',
      via: 'session',
    });
    const auth2 = new SoftAuthenticator();
    const pk = await svc.verifyRegistration({
      ceremonyId: reg2.ceremonyId,
      response: auth2.register(reg2.options, ORIGIN),
    });
    const login = await svc.authenticationOptions({ rpId: RP, origin: ORIGIN });
    const response = auth2.authenticate(login.options, ORIGIN);
    svc.revoke(pk.id);
    await expect(svc.verifyAuthentication({ ceremonyId: login.ceremonyId, response })).rejects.toThrow(
      /not registered/,
    );
  });

  it('rejects an assertion for another RP ID', async () => {
    env = createTestEnv();
    const svc = new PasskeyService(env.db);
    const auth = new SoftAuthenticator();
    const reg = await svc.registrationOptions({
      rpId: 'localhost',
      origin: 'http://localhost:7460',
      deviceName: 'x',
      via: 'desktop',
    });
    await svc.verifyRegistration({
      ceremonyId: reg.ceremonyId,
      response: auth.register(reg.options, 'http://localhost:7460'),
    });
    const login = await svc.authenticationOptions({ rpId: RP, origin: ORIGIN });
    const cred = auth.credentials[0]!;
    const response = auth.authenticate({ ...login.options, rpId: 'localhost' }, ORIGIN, cred);
    await expect(svc.verifyAuthentication({ ceremonyId: login.ceremonyId, response })).rejects.toBeInstanceOf(
      PasskeyError,
    );
  });
});
