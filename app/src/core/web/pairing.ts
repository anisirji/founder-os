import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

/**
 * One-time pairing codes (DECISIONS §35): a new browser may register a passkey only with a code shown in the
 * desktop app (Settings → Web access) or created from an existing passkey session. One code at a time,
 * 10 minutes, single use, and at most 5 wrong guesses before it is thrown away. Kept in memory only.
 */
export const PAIRING_TTL_MS = 10 * 60_000;
export const PAIRING_MAX_ATTEMPTS = 5;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I

export type PairingSource = 'desktop' | 'session';

const normalize = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
const digest = (code: string) => createHash('sha256').update(normalize(code)).digest();

export type ConsumeResult =
  | { ok: true; source: PairingSource }
  | { ok: false; reason: 'no_code' | 'expired' | 'wrong_code' | 'too_many_attempts' };

export class PairingCodes {
  private current: { hash: Buffer; expiresAt: number; source: PairingSource; attempts: number } | null = null;

  constructor(private readonly now: () => number = Date.now) {}

  /** New code (replaces any previous one). Shown as XXXX-XXXX. */
  create(source: PairingSource): { code: string; expiresAt: string } {
    let raw = '';
    for (let i = 0; i < 8; i += 1) raw += ALPHABET[randomInt(ALPHABET.length)];
    const expiresAt = this.now() + PAIRING_TTL_MS;
    this.current = { hash: digest(raw), expiresAt, source, attempts: 0 };
    return { code: `${raw.slice(0, 4)}-${raw.slice(4)}`, expiresAt: new Date(expiresAt).toISOString() };
  }

  cancel(): void {
    this.current = null;
  }

  status(): { active: boolean; expiresAt: string | null; source: PairingSource | null } {
    const c = this.current;
    if (!c || c.expiresAt <= this.now()) return { active: false, expiresAt: null, source: null };
    return { active: true, expiresAt: new Date(c.expiresAt).toISOString(), source: c.source };
  }

  consume(code: string): ConsumeResult {
    const c = this.current;
    if (!c) return { ok: false, reason: 'no_code' };
    if (c.expiresAt <= this.now()) {
      this.current = null;
      return { ok: false, reason: 'expired' };
    }
    if (normalize(code).length === 8 && timingSafeEqual(digest(code), c.hash)) {
      this.current = null;
      return { ok: true, source: c.source };
    }
    c.attempts += 1;
    if (c.attempts >= PAIRING_MAX_ATTEMPTS) {
      this.current = null;
      return { ok: false, reason: 'too_many_attempts' };
    }
    return { ok: false, reason: 'wrong_code' };
  }
}
