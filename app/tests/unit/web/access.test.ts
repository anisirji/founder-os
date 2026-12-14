import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AccessVerifier, teamUrl } from '@core/web/access';
import { fakeAccessTeam } from '../../helpers/accessJwt';

const cfg = { teamDomain: 'team', aud: 'AUD-1', ownerEmail: 'Owner@Example.com' };

describe('Cloudflare Access JWT', () => {
  it('normalises the team domain', () => {
    expect(teamUrl('team')).toBe('https://team.cloudflareaccess.com');
    expect(teamUrl('https://Team.cloudflareaccess.com/')).toBe('https://team.cloudflareaccess.com');
    expect(teamUrl('')).toBeNull();
    expect(teamUrl('bad domain')).toBeNull();
  });

  it('accepts a valid token for the owner and caches the team keys', async () => {
    const t = fakeAccessTeam();
    const v = new AccessVerifier(t.fetch);
    const tok = t.token({ aud: ['AUD-1'], email: 'owner@example.com' });
    expect(await v.verify(tok, cfg)).toEqual({ ok: true, email: 'owner@example.com' });
    expect(await v.verify(tok, cfg)).toMatchObject({ ok: true });
    expect(t.fetches).toBe(1);
    expect(v.lastOk?.email).toBe('owner@example.com');
  });

  it('rejects wrong audience, issuer, email, expiry, signature and algorithm', async () => {
    const t = fakeAccessTeam();
    const v = new AccessVerifier(t.fetch);
    const now = Math.floor(Date.now() / 1000);
    const cases: Array<[string, string]> = [
      [t.token({ aud: ['OTHER'], email: 'owner@example.com' }), 'another application'],
      [
        t.token({ aud: 'AUD-1', email: 'owner@example.com', iss: 'https://evil.cloudflareaccess.com' }),
        'another team',
      ],
      [t.token({ aud: 'AUD-1', email: 'someone@example.com' }), 'not the owner'],
      [t.token({ aud: 'AUD-1', email: 'owner@example.com', exp: now - 3600 }), 'expired'],
      [t.token({ aud: 'AUD-1', email: 'owner@example.com', nbf: now + 3600 }), 'not valid yet'],
      [
        t.token(
          { aud: 'AUD-1', email: 'owner@example.com' },
          { key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey },
        ),
        'signature',
      ],
      [t.token({ aud: 'AUD-1', email: 'owner@example.com' }, { alg: 'none' }), 'algorithm'],
      ['abc.def', 'Malformed'],
    ];
    for (const [tok, why] of cases) {
      const r = await v.verify(tok, cfg);
      expect(r.ok, why).toBe(false);
      expect(!r.ok && r.reason, why).toMatch(new RegExp(why, 'i'));
    }
    expect((await v.verify(undefined, cfg)).ok).toBe(false);
    expect(
      await v.verify(t.token({ aud: 'AUD-1', email: 'owner@example.com' }), { ...cfg, ownerEmail: null }),
    ).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/owner email/),
    });
  });

  it('refetches the keys when Cloudflare rotates them (unknown kid)', async () => {
    const t = fakeAccessTeam();
    let clock = Date.now();
    const v = new AccessVerifier(t.fetch, () => clock);
    expect((await v.verify(t.token({ aud: 'AUD-1', email: 'owner@example.com' }), cfg)).ok).toBe(true);
    t.rotate();
    clock += 60_000;
    expect((await v.verify(t.token({ aud: 'AUD-1', email: 'owner@example.com' }), cfg)).ok).toBe(true);
    expect(t.fetches).toBe(2);
  });
});
