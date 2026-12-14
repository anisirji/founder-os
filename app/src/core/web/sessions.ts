import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client';
import { newId } from '../db/ids';
import { webPasskeys, webSessions, type WebSessionRow } from '../db/tables/web';

/** Session cookie (DECISIONS §35): HttpOnly, Secure, SameSite=Strict, `__Host-` (no Domain, Path=/). */
export const SESSION_COOKIE = '__Host-fos_session';
/** rolling idle lifetime */
export const SESSION_IDLE_MS = 12 * 3600_000;
/** absolute cap, however active the session is */
export const SESSION_MAX_MS = 30 * 24 * 3600_000;
/** last_seen / expiry are written at most this often per session */
const TOUCH_MS = 60_000;

export const hashToken = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex');

export interface NewSession {
  passkeyId: string;
  rpId: string;
  userAgent?: string | null;
  ip?: string | null;
  accessEmail?: string | null;
}

/** Server-side session table: only SHA-256 hashes of the cookie value are stored. */
export class WebSessionStore {
  constructor(
    private readonly db: Db,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private expiry(created: Date, seen: Date): string {
    return new Date(
      Math.min(seen.getTime() + SESSION_IDLE_MS, created.getTime() + SESSION_MAX_MS),
    ).toISOString();
  }

  create(s: NewSession): { token: string; row: WebSessionRow } {
    const token = randomBytes(32).toString('base64url');
    const t = this.now();
    const iso = t.toISOString();
    const row: WebSessionRow = {
      id: newId(),
      createdAt: iso,
      updatedAt: iso,
      deletedAt: null,
      tokenHash: hashToken(token),
      passkeyId: s.passkeyId,
      rpId: s.rpId,
      userAgent: s.userAgent?.slice(0, 300) ?? null,
      ip: s.ip ?? null,
      accessEmail: s.accessEmail ?? null,
      lastSeenAt: iso,
      expiresAt: this.expiry(t, t),
      revokedAt: null,
    };
    this.db.insert(webSessions).values(row).run();
    return { token, row };
  }

  /** The live session for a cookie value (and rolls its expiry), or null. */
  verify(token: string | undefined, rpId: string): WebSessionRow | null {
    if (!token || token.length > 200) return null;
    const row = this.db
      .select()
      .from(webSessions)
      .where(eq(webSessions.tokenHash, hashToken(token)))
      .get();
    if (!row || row.revokedAt || row.deletedAt || row.rpId !== rpId) return null;
    const t = this.now();
    if (Date.parse(row.expiresAt) <= t.getTime()) return null;
    const pk = this.db.select().from(webPasskeys).where(eq(webPasskeys.id, row.passkeyId)).get();
    if (!pk || pk.revokedAt || pk.deletedAt) return null;
    if (t.getTime() - Date.parse(row.lastSeenAt) >= TOUCH_MS) {
      const patch = {
        lastSeenAt: t.toISOString(),
        updatedAt: t.toISOString(),
        expiresAt: this.expiry(new Date(row.createdAt), t),
      };
      this.db.update(webSessions).set(patch).where(eq(webSessions.id, row.id)).run();
      return { ...row, ...patch };
    }
    return row;
  }

  /** Seconds until the cookie should expire (the browser side of the rolling window). */
  cookieMaxAge(row: WebSessionRow): number {
    return Math.max(0, Math.floor((Date.parse(row.expiresAt) - this.now().getTime()) / 1000));
  }

  revoke(id: string): boolean {
    const iso = this.now().toISOString();
    const r = this.db
      .update(webSessions)
      .set({ revokedAt: iso, updatedAt: iso })
      .where(and(eq(webSessions.id, id), isNull(webSessions.revokedAt)))
      .run();
    return r.changes > 0;
  }

  revokeForPasskey(passkeyId: string): number {
    const iso = this.now().toISOString();
    return this.db
      .update(webSessions)
      .set({ revokedAt: iso, updatedAt: iso })
      .where(and(eq(webSessions.passkeyId, passkeyId), isNull(webSessions.revokedAt)))
      .run().changes;
  }

  /** Sessions that are neither revoked nor expired, newest activity first. */
  listActive(): WebSessionRow[] {
    const t = this.now().getTime();
    return this.db
      .select()
      .from(webSessions)
      .where(and(isNull(webSessions.revokedAt), isNull(webSessions.deletedAt)))
      .orderBy(desc(webSessions.lastSeenAt))
      .all()
      .filter((r) => Date.parse(r.expiresAt) > t);
  }
}
