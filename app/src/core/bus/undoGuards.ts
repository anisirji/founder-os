/**
 * Undo guards (additive foundation hook): a domain can refuse ⌘Z for a batch whose rows are still referenced by
 * records that must stay intact (e.g. a profile version an employer's submission was made from). Add
 * `src/core/<domain>/<name>.undoguard.ts` with a default export `(db, rows) => string | null`; a returned string
 * is the refusal message (the undo command throws `conflict` with it). Collected here, so `undo` needs no edits.
 */
import type { Db } from '../db/client';
import type { changeLog } from '../db/schema';

export type ChangeLogRow = typeof changeLog.$inferSelect;
export type UndoGuard = (db: Db, rows: ChangeLogRow[]) => string | null;

const modules = import.meta.glob<UndoGuard>('../**/*.undoguard.ts', { eager: true, import: 'default' });
const guards = Object.values(modules).filter((g): g is UndoGuard => typeof g === 'function');

/** The first refusal message, or null when the batch may be undone. */
export function checkUndoGuards(db: Db, rows: ChangeLogRow[]): string | null {
  for (const g of guards) {
    const msg = g(db, rows);
    if (msg) return msg;
  }
  return null;
}
