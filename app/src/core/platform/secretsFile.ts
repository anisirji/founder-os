import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { SecretsStore } from './index';

/** Encryption backend (Electron safeStorage in the app; a fake in tests). */
export interface SecretCipher {
  isAvailable(): boolean;
  encrypt(value: string): Buffer;
  /** Throws when the value was encrypted with a different key (e.g. the pre-rename Keychain item). */
  decrypt(data: Buffer): string;
}

export interface FileSecretsStore extends SecretsStore {
  needsReentry(name: string): boolean;
  /** Names currently marked "needs re-entry". */
  listNeedsReentry(): string[];
  /**
   * Test-decrypts every stored secret once and marks the ones that fail. Values are discarded, never
   * logged or returned. Returns the names that need re-entry.
   */
  verifyAll(): string[];
}

/** Next to secrets.json: `{ "needsReentry": ["anthropic.api_key", …] }`. Names only, never values. */
export const SECRETS_STATUS_FILE = 'secrets-status.json';

/**
 * Secrets encrypted with `cipher` and stored base64 in `file` (0600). A value that cannot be decrypted —
 * after the app rename the Keychain item ("<productName> Safe Storage") is a new one, so values written by
 * the old app no longer decrypt — is NOT deleted: it is marked "needs re-entry" (Settings shows it) and
 * `get` returns null. Saving a new value or deleting the secret clears the mark.
 */
export function createFileSecretsStore(file: string, cipher: SecretCipher): FileSecretsStore {
  const statusFile = join(dirname(file), SECRETS_STATUS_FILE);

  const readJson = <T>(path: string, fallback: T): T => {
    if (!existsSync(path)) return fallback;
    try {
      return JSON.parse(readFileSync(path, 'utf8')) as T;
    } catch {
      return fallback;
    }
  };
  const writeJson = (path: string, data: unknown) => {
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    renameSync(tmp, path);
  };
  const read = () => readJson<Record<string, string>>(file, {});
  const flagged = () => new Set(readJson<{ needsReentry?: string[] }>(statusFile, {}).needsReentry ?? []);
  const setFlag = (name: string, on: boolean) => {
    const s = flagged();
    if (s.has(name) === on) return;
    if (on) s.add(name);
    else s.delete(name);
    writeJson(statusFile, { needsReentry: [...s].sort() });
  };

  const tryDecrypt = (name: string, enc: string): string | null => {
    try {
      const value = cipher.decrypt(Buffer.from(enc, 'base64'));
      setFlag(name, false);
      return value;
    } catch {
      console.error(`[secrets] could not decrypt "${name}"; marked as needing re-entry`);
      setFlag(name, true);
      return null;
    }
  };

  return {
    isAvailable: () => cipher.isAvailable(),
    has: (name) => name in read(),
    get(name) {
      const enc = read()[name];
      if (!enc) return null;
      return tryDecrypt(name, enc);
    },
    set(name, value) {
      const data = read();
      data[name] = cipher.encrypt(value).toString('base64');
      writeJson(file, data);
      setFlag(name, false);
    },
    delete(name) {
      const data = read();
      if (name in data) {
        delete data[name];
        writeJson(file, data);
      }
      setFlag(name, false);
    },
    needsReentry: (name) => name in read() && flagged().has(name),
    listNeedsReentry() {
      const stored = read();
      return [...flagged()].filter((n) => n in stored).sort();
    },
    verifyAll() {
      for (const [name, enc] of Object.entries(read())) tryDecrypt(name, enc);
      return this.listNeedsReentry();
    },
  };
}
