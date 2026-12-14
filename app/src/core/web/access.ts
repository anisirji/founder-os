import { createPublicKey, verify as verifySig, type JsonWebKey, type KeyObject } from 'node:crypto';

/**
 * Cloudflare Access (DECISIONS §35, lock 1). When the owner sets the Zero Trust team domain and the Access
 * application's AUD tag, every UI / API / auth request that arrives through the tunnel must carry a valid
 * `Cf-Access-Jwt-Assertion`: RS256 signed by one of the team's keys (https://<team>.cloudflareaccess.com/cdn-cgi/access/certs,
 * cached), `iss` = the team URL, `aud` contains the AUD tag, not expired, and `email` = the owner email.
 */
export const ACCESS_HEADER = 'cf-access-jwt-assertion';
const CERTS_TTL_MS = 3600_000;
const REFETCH_MIN_MS = 30_000;
const SKEW_S = 60;

export interface AccessConfig {
  teamDomain: string | null;
  aud: string | null;
  ownerEmail: string | null;
}

export type AccessResult = { ok: true; email: string } | { ok: false; reason: string };

/** "myteam", "myteam.cloudflareaccess.com" or "https://myteam.cloudflareaccess.com/" → https://myteam.cloudflareaccess.com */
export function teamUrl(teamDomain: string | null | undefined): string | null {
  if (!teamDomain) return null;
  let s = teamDomain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
  if (!s) return null;
  if (!s.includes('.')) s = `${s}.cloudflareaccess.com`;
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(s)) return null;
  return `https://${s}`;
}

export const accessConfigured = (c: AccessConfig) => !!(teamUrl(c.teamDomain) && c.aud?.trim());

type FetchFn = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

interface Jwk extends JsonWebKey {
  kid?: string;
}

function decodePart<T>(part: string): T | null {
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

export class AccessVerifier {
  private readonly cache = new Map<string, { keys: Map<string, KeyObject>; fetchedAt: number }>();
  /** last good / bad verification, for Settings ("JWT verified for <email>") */
  lastOk: { email: string; at: string } | null = null;
  lastError: { reason: string; at: string } | null = null;

  constructor(
    private readonly fetchFn: FetchFn = (url) => fetch(url),
    private readonly now: () => number = Date.now,
  ) {}

  private async keys(team: string, kid: string): Promise<KeyObject | null> {
    const t = this.now();
    let entry = this.cache.get(team);
    const stale = !entry || t - entry.fetchedAt > CERTS_TTL_MS;
    const unknownKid = entry && !entry.keys.has(kid) && t - entry.fetchedAt > REFETCH_MIN_MS;
    if (stale || unknownKid) {
      try {
        const res = await this.fetchFn(`${team}/cdn-cgi/access/certs`);
        if (!res.ok) throw new Error(`certs HTTP ${res.status}`);
        const body = (await res.json()) as { keys?: Jwk[] };
        const keys = new Map<string, KeyObject>();
        for (const k of body.keys ?? []) {
          if (!k.kid || k.kty !== 'RSA') continue;
          try {
            keys.set(k.kid, createPublicKey({ key: k, format: 'jwk' }));
          } catch {
            /* skip malformed key */
          }
        }
        entry = { keys, fetchedAt: t };
        this.cache.set(team, entry);
      } catch (e) {
        if (!entry) throw e; // keep serving the cached keys while Cloudflare is unreachable
      }
    }
    return entry?.keys.get(kid) ?? null;
  }

  async verify(token: string | undefined, cfg: AccessConfig): Promise<AccessResult> {
    const out = await this.check(token, cfg);
    const at = new Date(this.now()).toISOString();
    if (out.ok) this.lastOk = { email: out.email, at };
    else this.lastError = { reason: out.reason, at };
    return out;
  }

  private async check(token: string | undefined, cfg: AccessConfig): Promise<AccessResult> {
    const team = teamUrl(cfg.teamDomain);
    const aud = cfg.aud?.trim();
    if (!team || !aud) return { ok: false, reason: 'Cloudflare Access is not configured' };
    if (!cfg.ownerEmail) return { ok: false, reason: 'Set the owner email in Settings → Web access' };
    if (!token) return { ok: false, reason: 'No Cloudflare Access token on the request' };
    const parts = token.split('.');
    if (parts.length !== 3) return { ok: false, reason: 'Malformed Access token' };
    const [h, p, s] = parts as [string, string, string];
    const header = decodePart<{ alg?: string; kid?: string }>(h);
    const claims = decodePart<{
      iss?: string;
      aud?: string | string[];
      exp?: number;
      nbf?: number;
      iat?: number;
      email?: string;
    }>(p);
    if (!header || !claims) return { ok: false, reason: 'Malformed Access token' };
    if (header.alg !== 'RS256' || !header.kid)
      return { ok: false, reason: 'Unsupported Access token algorithm' };
    let key: KeyObject | null;
    try {
      key = await this.keys(team, header.kid);
    } catch (e) {
      return { ok: false, reason: `Could not fetch the Access signing keys: ${(e as Error).message}` };
    }
    if (!key) return { ok: false, reason: 'Access token signed with an unknown key' };
    const valid = verifySig('RSA-SHA256', Buffer.from(`${h}.${p}`), key, Buffer.from(s, 'base64url'));
    if (!valid) return { ok: false, reason: 'Access token signature is invalid' };
    if (claims.iss !== team) return { ok: false, reason: 'Access token is from another team' };
    const auds = Array.isArray(claims.aud) ? claims.aud : claims.aud ? [claims.aud] : [];
    if (!auds.includes(aud)) return { ok: false, reason: 'Access token is for another application (AUD)' };
    const nowS = Math.floor(this.now() / 1000);
    if (typeof claims.exp !== 'number' || claims.exp + SKEW_S < nowS)
      return { ok: false, reason: 'Access token expired' };
    if (typeof claims.nbf === 'number' && claims.nbf - SKEW_S > nowS)
      return { ok: false, reason: 'Access token not valid yet' };
    const email = (claims.email ?? '').toLowerCase();
    if (!email || email !== cfg.ownerEmail.trim().toLowerCase())
      return { ok: false, reason: `Access identity ${email || '(none)'} is not the owner` };
    return { ok: true, email };
  }
}
