/** Job documents on disk: under the attachments dir, stored in the DB as RELATIVE paths (CONVENTIONS §4). */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { getPlatform } from '../platform';

export const JOB_FILES_DIR = 'jobs/documents';

export function absoluteJobPath(relative: string): string {
  return join(getPlatform().paths.attachments, relative);
}

export function writeJobFile(relative: string, data: Uint8Array): string {
  const abs = absoluteJobPath(relative);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, data);
  return abs;
}

export function jobFileExists(relative: string | null | undefined): boolean {
  return !!relative && existsSync(absoluteJobPath(relative));
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
