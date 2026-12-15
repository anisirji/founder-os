import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, isNull } from 'drizzle-orm';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import type { Db } from '../db/client';
import { newId } from '../db/ids';
import { webPasskeys, type WebPasskeyRow } from '../db/tables/web';

/**
 * Passkeys (WebAuthn) for the web version (DECISIONS §35, lock 2). One owner, discoverable credentials, user
 * verification required (Touch ID / Face ID). Challenges live in memory for 5 minutes and are single use.
 * Who may START a registration (pairing code or existing session) is decided by the HTTP layer.
 */
export const RP_NAME = 'Founder OS';
const OWNER_USER_ID = new TextEncoder().encode('founder-os-owner');
const CEREMONY_TTL_MS = 5 * 60_000;

/**
 * Remembered browsers (no passkey): for devices that cannot create one (no screen lock, no Windows Hello, …).
 * Allowed only with the same pairing code from the Mac; the browser keeps a random secret in an HttpOnly cookie and
 * this table keeps its SHA-256 in `public_key`. A new session needs that cookie AND the browser's short password
 * (scrypt); after MAX_PASSWORD_ATTEMPTS wrong passwords the browser is revoked and must be paired again. Rows share the passkey table so listing, revoking and session
 * checks work unchanged; `credential_id` starts with `device:` (never valid base64url, so never a WebAuthn id).
 */
export const DEVICE_PREFIX = 'device:';
/** a remembered browser that is not used for this long must be paired again */
export const DEVICE_IDLE_MS = 90 * 24 * 3600_000;
export const isRememberedBrowser = (row: Pick<WebPasskeyRow, 'credentialId'>) =>
  row.credentialId.startsWith(DEVICE_PREFIX);
export const PASSWORD_MIN = 4;
export const PASSWORD_MAX = 64;
export const MAX_PASSWORD_ATTEMPTS = 5;
const sha256 = (v: string) => createHash('sha256').update(v, 'utf8').digest();
const SCRYPT = { N: 16384, r: 8, p: 1 } as const;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password.normalize('NFKC'), salt, 32, SCRYPT);
  return `scrypt$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export function checkPassword(password: string, stored: string | null): boolean {
  const [kind, salt, hash] = (stored ?? '').split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64url');
  const got = scryptSync(password.normalize('NFKC'), Buffer.from(salt, 'base64url'), want.length, SCRYPT);
  return want.length === got.length && timingSafeEqual(want, got);
}

export type UnlockResult =
  { ok: true; row: WebPasskeyRow } | { ok: false; locked: boolean; attemptsLeft: number };

export type PasskeySource = 'desktop' | 'session';

interface Ceremony {
  kind: 'register' | 'login';
  challenge: string;
  rpId: string;
  origin: string;
  expiresAt: number;
  deviceName?: string;
  via?: PasskeySource;
}

export class PasskeyError extends Error {}

const b64u = (u: Uint8Array) => Buffer.from(u.buffer, u.byteOffset, u.byteLength).toString('base64url');

export class PasskeyService {
  private readonly ceremonies = new Map<string, Ceremony>();

  constructor(
    private readonly db: Db,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private sweep(): void {
    const t = this.now().getTime();
    for (const [id, c] of this.ceremonies) if (c.expiresAt <= t) this.ceremonies.delete(id);
  }

  private take(id: unknown, kind: Ceremony['kind']): Ceremony {
    this.sweep();
    const c = typeof id === 'string' ? this.ceremonies.get(id) : undefined;
    if (!c || c.kind !== kind) throw new PasskeyError('This sign-in attempt expired. Try again.');
    this.ceremonies.delete(id as string);
    return c;
  }

  private remember(c: Omit<Ceremony, 'expiresAt'>): string {
    this.sweep();
    if (this.ceremonies.size > 200) this.ceremonies.clear(); // flood guard (rate limits sit in front)
    const id = randomBytes(16).toString('base64url');
    this.ceremonies.set(id, { ...c, expiresAt: this.now().getTime() + CEREMONY_TTL_MS });
    return id;
  }

  /** Real WebAuthn passkeys only (no remembered browsers), for the sign-in ceremonies. */
  listPasskeys(rpId?: string): WebPasskeyRow[] {
    return this.list(rpId).filter((p) => !isRememberedBrowser(p));
  }

  /** Remember this browser without a passkey; the returned token goes in the device cookie (shown nowhere else). */
  createRememberedBrowser(o: { rpId: string; deviceName: string; via: PasskeySource; password: string }): {
    token: string;
    row: WebPasskeyRow;
  } {
    const id = newId();
    const secret = randomBytes(32).toString('base64url');
    const iso = this.now().toISOString();
    const row: WebPasskeyRow = {
      id,
      createdAt: iso,
      updatedAt: iso,
      deletedAt: null,
      credentialId: `${DEVICE_PREFIX}${id}`,
      publicKey: sha256(secret).toString('hex'),
      counter: 0,
      transports: null,
      rpId: o.rpId,
      deviceName: o.deviceName.slice(0, 80),
      backedUp: false,
      addedVia: o.via,
      lastUsedAt: iso,
      revokedAt: null,
      passwordHash: hashPassword(o.password),
      failedAttempts: 0,
    };
    this.db.insert(webPasskeys).values(row).run();
    return { token: `${id}.${secret}`, row };
  }

  /** The remembered browser for a device cookie, or null (does not sign in: that needs its password). */
  rememberedBrowser(token: string | undefined, rpId: string): WebPasskeyRow | null {
    if (!token || token.length > 200) return null;
    const dot = token.indexOf('.');
    if (dot < 1) return null;
    const row = this.get(token.slice(0, dot));
    if (!row || !isRememberedBrowser(row) || row.revokedAt || row.deletedAt || row.rpId !== rpId) return null;
    const want = Buffer.from(row.publicKey, 'hex');
    const got = sha256(token.slice(dot + 1));
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    if (this.now().getTime() - Date.parse(row.lastUsedAt ?? row.createdAt) > DEVICE_IDLE_MS) return null;
    return row;
  }

  /** Check a remembered browser's password: success resets the counter, the last allowed miss revokes it. */
  unlockRememberedBrowser(row: WebPasskeyRow, password: string): UnlockResult {
    const iso = this.now().toISOString();
    if (password.length <= PASSWORD_MAX && checkPassword(password, row.passwordHash)) {
      this.db
        .update(webPasskeys)
        .set({ failedAttempts: 0, lastUsedAt: iso, updatedAt: iso })
        .where(eq(webPasskeys.id, row.id))
        .run();
      return { ok: true, row: { ...row, failedAttempts: 0, lastUsedAt: iso, updatedAt: iso } };
    }
    const failed = row.failedAttempts + 1;
    const locked = failed >= MAX_PASSWORD_ATTEMPTS || !row.passwordHash;
    this.db
      .update(webPasskeys)
      .set({ failedAttempts: failed, updatedAt: iso, ...(locked ? { revokedAt: iso } : {}) })
      .where(eq(webPasskeys.id, row.id))
      .run();
    return { ok: false, locked, attemptsLeft: locked ? 0 : MAX_PASSWORD_ATTEMPTS - failed };
  }

  /** Active (not revoked) passkeys and remembered browsers, optionally for one RP ID. */
  list(rpId?: string): WebPasskeyRow[] {
    return this.db
      .select()
      .from(webPasskeys)
      .where(
        and(
          isNull(webPasskeys.revokedAt),
          isNull(webPasskeys.deletedAt),
          ...(rpId ? [eq(webPasskeys.rpId, rpId)] : []),
        ),
      )
      .orderBy(desc(webPasskeys.createdAt))
      .all();
  }

  get(id: string): WebPasskeyRow | null {
    return this.db.select().from(webPasskeys).where(eq(webPasskeys.id, id)).get() ?? null;
  }

  revoke(id: string): boolean {
    const iso = this.now().toISOString();
    return (
      this.db
        .update(webPasskeys)
        .set({ revokedAt: iso, updatedAt: iso })
        .where(and(eq(webPasskeys.id, id), isNull(webPasskeys.revokedAt)))
        .run().changes > 0
    );
  }

  async registrationOptions(o: {
    rpId: string;
    origin: string;
    deviceName: string;
    via: PasskeySource;
  }): Promise<{ ceremonyId: string; options: PublicKeyCredentialCreationOptionsJSON }> {
    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID: o.rpId,
      userName: 'owner',
      userDisplayName: 'Founder OS owner',
      userID: OWNER_USER_ID,
      attestationType: 'none',
      excludeCredentials: this.listPasskeys(o.rpId).map((p) => ({
        id: p.credentialId,
        ...(p.transports ? { transports: p.transports } : {}),
      })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      timeout: CEREMONY_TTL_MS,
    });
    const ceremonyId = this.remember({
      kind: 'register',
      challenge: options.challenge,
      rpId: o.rpId,
      origin: o.origin,
      deviceName: o.deviceName,
      via: o.via,
    });
    return { ceremonyId, options };
  }

  async verifyRegistration(o: { ceremonyId: unknown; response: unknown }): Promise<WebPasskeyRow> {
    const c = this.take(o.ceremonyId, 'register');
    let out;
    try {
      out = await verifyRegistrationResponse({
        response: o.response as RegistrationResponseJSON,
        expectedChallenge: c.challenge,
        expectedOrigin: c.origin,
        expectedRPID: c.rpId,
        requireUserVerification: true,
      });
    } catch (e) {
      throw new PasskeyError(`The passkey could not be verified: ${(e as Error).message}`);
    }
    if (!out.verified) throw new PasskeyError('The passkey could not be verified.');
    const info = out.registrationInfo;
    const iso = this.now().toISOString();
    const row: WebPasskeyRow = {
      id: newId(),
      createdAt: iso,
      updatedAt: iso,
      deletedAt: null,
      credentialId: info.credential.id,
      publicKey: b64u(info.credential.publicKey),
      counter: info.credential.counter,
      transports: info.credential.transports ?? null,
      rpId: c.rpId,
      deviceName: (c.deviceName ?? 'Browser').slice(0, 80),
      backedUp: info.credentialBackedUp,
      addedVia: c.via ?? 'desktop',
      lastUsedAt: iso,
      revokedAt: null,
      passwordHash: null,
      failedAttempts: 0,
    };
    try {
      this.db.insert(webPasskeys).values(row).run();
    } catch {
      throw new PasskeyError('This passkey is already registered.');
    }
    return row;
  }

  async authenticationOptions(o: {
    rpId: string;
    origin: string;
  }): Promise<{ ceremonyId: string; options: PublicKeyCredentialRequestOptionsJSON }> {
    const options = await generateAuthenticationOptions({
      rpID: o.rpId,
      userVerification: 'required',
      allowCredentials: this.listPasskeys(o.rpId).map((p) => ({
        id: p.credentialId,
        ...(p.transports ? { transports: p.transports } : {}),
      })),
      timeout: CEREMONY_TTL_MS,
    });
    const ceremonyId = this.remember({
      kind: 'login',
      challenge: options.challenge,
      rpId: o.rpId,
      origin: o.origin,
    });
    return { ceremonyId, options };
  }

  async verifyAuthentication(o: { ceremonyId: unknown; response: unknown }): Promise<WebPasskeyRow> {
    const c = this.take(o.ceremonyId, 'login');
    const response = o.response as AuthenticationResponseJSON;
    const credId = typeof response?.id === 'string' ? response.id : '';
    const pk = this.db.select().from(webPasskeys).where(eq(webPasskeys.credentialId, credId)).get();
    if (!pk || isRememberedBrowser(pk) || pk.revokedAt || pk.deletedAt || pk.rpId !== c.rpId)
      throw new PasskeyError('This passkey is not registered with Founder OS (or was removed).');
    let out;
    try {
      out = await verifyAuthenticationResponse({
        response,
        expectedChallenge: c.challenge,
        expectedOrigin: c.origin,
        expectedRPID: c.rpId,
        credential: {
          id: pk.credentialId,
          publicKey: new Uint8Array(Buffer.from(pk.publicKey, 'base64url')),
          counter: pk.counter,
          ...(pk.transports ? { transports: pk.transports } : {}),
        },
        requireUserVerification: true,
      });
    } catch (e) {
      throw new PasskeyError(`The passkey could not be verified: ${(e as Error).message}`);
    }
    if (!out.verified) throw new PasskeyError('The passkey could not be verified.');
    const iso = this.now().toISOString();
    this.db
      .update(webPasskeys)
      .set({ counter: out.authenticationInfo.newCounter, lastUsedAt: iso, updatedAt: iso })
      .where(eq(webPasskeys.id, pk.id))
      .run();
    return { ...pk, counter: out.authenticationInfo.newCounter, lastUsedAt: iso };
  }
}
