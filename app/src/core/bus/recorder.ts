import { eq, getTableName } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { Change } from '@shared/result';
import type { Db } from '../db/client';
import { newId } from '../db/ids';
import { CommandError } from './types';
import { stableStringify } from './stable';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Table = SQLiteTable & { id: any; $inferInsert: any; $inferSelect: any };
type BaseKeys = 'id' | 'createdAt' | 'updatedAt' | 'deletedAt';
export type InsertValues<T extends Table> = Omit<T['$inferInsert'], BaseKeys> & { id?: string };
export type PatchValues<T extends Table> = Partial<Omit<T['$inferInsert'], BaseKeys>>;

/**
 * Change-recording write helpers available on `ctx`. Every write made through them is captured
 * (before/after) and later persisted to change_log by the bus, so the batch is undoable.
 * Never write bus-managed tables with raw `ctx.db.insert/update` — use these.
 */
export interface Recorder {
  /** Insert a row; fills id (ulid), created_at, updated_at. Returns the stored row. */
  insert<T extends Table>(table: T, values: InsertValues<T>): T['$inferSelect'];
  /**
   * Patch a row by id; bumps updated_at. Throws not_found if missing or soft-deleted.
   * If no field actually changes, nothing is written or logged and the current row is returned.
   */
  update<T extends Table>(table: T, id: string, patch: PatchValues<T>): T['$inferSelect'];
  /** Soft delete (sets deleted_at). */
  softDelete<T extends Table>(table: T, id: string): T['$inferSelect'];
  /** Physically delete a row (rare; prefer softDelete). */
  hardDelete<T extends Table>(table: T, id: string): void;
  /** Read a live (not soft-deleted) row by id, or throw not_found. */
  getOrThrow<T extends Table>(table: T, id: string): T['$inferSelect'];
  /** Insert an exact row snapshot (used by undo to restore deleted rows). */
  restoreRow<T extends Table>(table: T, row: Record<string, unknown>): T['$inferSelect'];
  /** Replace a row with an exact snapshot (used by undo). */
  replaceRow<T extends Table>(table: T, id: string, row: Record<string, unknown>): T['$inferSelect'];
}

export function createRecorder(getDb: () => Db, nowIso: () => string, changes: Change[]): Recorder {
  const db = () => getDb() as any;
  const select = (table: Table, id: string) => db().select().from(table).where(eq(table.id, id)).get();
  const push = (table: Table, entityId: string, op: Change['op'], before: unknown, after: unknown) => {
    changes.push({
      entity: getTableName(table),
      entityId,
      op,
      before: (before ?? null) as Change['before'],
      after: (after ?? null) as Change['after'],
    });
  };

  const recorder: Recorder = {
    insert(table, values) {
      const ts = nowIso();
      const row = { ...values, id: values.id ?? newId(), createdAt: ts, updatedAt: ts };
      const stored = db().insert(table).values(row).returning().get();
      push(table, stored.id, 'insert', null, stored);
      return stored;
    },
    update(table, id, patch) {
      const before = recorder.getOrThrow(table, id);
      // No-op patches write nothing and log nothing (keeps background sync from flooding change_log).
      const changed = Object.entries(patch as Record<string, unknown>).some(
        ([k, v]) => v !== undefined && stableStringify(v) !== stableStringify(before[k]),
      );
      if (!changed) return before;
      const stored = db()
        .update(table)
        .set({ ...patch, updatedAt: nowIso() })
        .where(eq(table.id, id))
        .returning()
        .get();
      push(table, id, 'update', before, stored);
      return stored;
    },
    softDelete(table, id) {
      const before = recorder.getOrThrow(table, id);
      const ts = nowIso();
      const stored = db()
        .update(table)
        .set({ deletedAt: ts, updatedAt: ts })
        .where(eq(table.id, id))
        .returning()
        .get();
      push(table, id, 'update', before, stored);
      return stored;
    },
    hardDelete(table, id) {
      const before = select(table, id);
      if (!before) throw new CommandError('not_found', `${getTableName(table)} ${id} not found`);
      db().delete(table).where(eq(table.id, id)).run();
      push(table, id, 'delete', before, null);
    },
    getOrThrow(table, id) {
      const row = select(table, id);
      if (!row || row.deletedAt)
        throw new CommandError('not_found', `${getTableName(table)} ${id} not found`);
      return row;
    },
    restoreRow(table, row) {
      const stored = db().insert(table).values(row).returning().get();
      push(table, stored.id, 'insert', null, stored);
      return stored;
    },
    replaceRow(table, id, row) {
      const before = select(table, id);
      if (!before) throw new CommandError('not_found', `${getTableName(table)} ${id} not found`);
      const stored = db().update(table).set(row).where(eq(table.id, id)).returning().get();
      push(table, id, 'update', before, stored);
      return stored;
    },
  };
  return recorder;
}
