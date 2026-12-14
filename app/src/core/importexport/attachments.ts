/** Stores verified import attachments under <attachments>/YYYY/MM/<ulid>.<ext> (paths in the DB stay relative). */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { newId } from '../db/ids';
import { getPlatform } from '../platform';
import type { ImporterDeps } from './importer';

export function attachmentStore(now: Date): Pick<ImporterDeps, 'storeAttachment' | 'removeStoredAttachment'> {
  const root = () => getPlatform().paths.attachments;
  return {
    storeAttachment(file) {
      const y = String(now.getUTCFullYear());
      const m = String(now.getUTCMonth() + 1).padStart(2, '0');
      const rel = `${y}/${m}/${newId()}${extname(file.original_name).toLowerCase()}`;
      mkdirSync(join(root(), y, m), { recursive: true });
      writeFileSync(join(root(), rel), file.bytes);
      return rel;
    },
    removeStoredAttachment(rel) {
      rmSync(join(root(), rel), { force: true });
    },
  };
}
