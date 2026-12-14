import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';

/** A local stand-in for a Cloudflare Access team: its JWKS and RS256-signed `Cf-Access-Jwt-Assertion` tokens. */
export function fakeAccessTeam(team = 'https://team.cloudflareaccess.com') {
  const mk = (kid: string) => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    return {
      kid,
      privateKey,
      jwk: { ...(publicKey.export({ format: 'jwk' }) as object), kid, alg: 'RS256', use: 'sig' },
    };
  };
  const keys = [mk('k1')];
  let fetches = 0;
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return {
    team,
    get fetches() {
      return fetches;
    },
    rotate() {
      keys.push(mk(`k${keys.length + 1}`));
    },
    fetch: async (url: string) => {
      fetches += 1;
      if (url !== `${team}/cdn-cgi/access/certs`) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ keys: keys.map((k) => k.jwk) }) };
    },
    token(claims: Record<string, unknown>, o: { kid?: string; alg?: string; key?: KeyObject } = {}) {
      const k = keys.find((x) => x.kid === (o.kid ?? keys[keys.length - 1]!.kid)) ?? keys[0]!;
      const now = Math.floor(Date.now() / 1000);
      const h = b64({ alg: o.alg ?? 'RS256', kid: o.kid ?? k.kid, typ: 'JWT' });
      const p = b64({ iss: team, iat: now, nbf: now, exp: now + 3600, type: 'app', ...claims });
      const s = sign('RSA-SHA256', Buffer.from(`${h}.${p}`), o.key ?? k.privateKey).toString('base64url');
      return `${h}.${p}.${s}`;
    },
  };
}
