import { randomBytes } from 'node:crypto';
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

  /** Active (not revoked) passkeys, optionally for one RP ID. */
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
      excludeCredentials: this.list(o.rpId).map((p) => ({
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
      allowCredentials: this.list(o.rpId).map((p) => ({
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
    if (!pk || pk.revokedAt || pk.deletedAt || pk.rpId !== c.rpId)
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
