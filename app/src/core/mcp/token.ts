import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** A fresh MCP bearer token: 32 random bytes, base64url (43 chars, header-safe). */
export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Write the token for the stdio shim to read. Owner-only permissions (0600), atomic rename.
 * The canonical copy stays in safeStorage; this file exists only so the shim can authenticate.
 */
export async function writeTokenFile(path: string, token: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, `${token}\n`, { mode: 0o600 });
  await chmod(tmp, 0o600);
  await rename(tmp, path);
}

export async function readTokenFile(path: string): Promise<string> {
  return parseTokenFile(await readFile(path, 'utf8'), path);
}

export function readTokenFileSync(path: string): string {
  return parseTokenFile(readFileSync(path, 'utf8'), path);
}

function parseTokenFile(raw: string, path: string): string {
  const token = raw.trim();
  if (!token) throw new Error(`MCP token file is empty: ${path}`);
  return token;
}
