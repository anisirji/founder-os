import { safeStorage } from 'electron';
import { createFileSecretsStore, type FileSecretsStore } from '@core/platform/secretsFile';

/**
 * safeStorage-backed secrets: values are encrypted with the macOS Keychain key ("Founder OS Safe Storage")
 * and stored base64 in <userData>/secrets.json (0600). Nothing here ever logs a value. Values that no longer
 * decrypt (written under the pre-rename Keychain item) are kept and marked "needs re-entry".
 */
export function createSecretsStore(file: string): FileSecretsStore {
  return createFileSecretsStore(file, {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (value) => safeStorage.encryptString(value),
    decrypt: (data) => safeStorage.decryptString(data),
  });
}
