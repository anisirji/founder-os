/**
 * Keeps the FTS5 index (`fts_docs`) in step with the searchable tables: task text, goals, inbox text,
 * transcripts, check-in text and review narration. The index is derived data (rebuildable at any time), so it is
 * maintained here instead of in every domain's commands: the first sync per DB handle rebuilds everything; later
 * syncs re-index exactly the rows named in `change_log` since the last sync (inserts, edits, soft deletes and
 * undo all land there). It runs after every DB change (search-index.service) and before every search.
 */
import { and, gt, inArray, max, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { deleteFtsDoc, upsertFtsDoc } from '../db/fts';
import { changeLog, checkins, goals, inboxItems, reviews, tasks } from '../db/schema';
import { aiMessages } from '../db/tables/chat';

export const SEARCH_TYPES = [
  'task',
  'goal',
  'inbox_item',
  'transcript',
  'checkin',
  'review',
  'ai_message',
] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

const join = (...parts: Array<string | null | undefined>) =>
  parts
    .map((p) => p?.trim())
    .filter(Boolean)
    .join('\n');

const INDEXED = ['tasks', 'goals', 'inbox_items', 'checkins', 'reviews', 'ai_messages'] as const;
type Indexed = (typeof INDEXED)[number];

/** Newest change_log id already indexed, per DB handle. */
const watermarks = new WeakMap<object, string>();

export function resetSearchIndexWatermark(db: Db): void {
  watermarks.delete(db);
}

function indexRows(db: Db, entity: Indexed, ids: string[] | null): number {
  const pick = (col: Parameters<typeof inArray>[0]) => (ids ? inArray(col, ids) : undefined);
  let n = 0;
  const seen = new Set<string>();
  const each = <R extends { id: string; deletedAt: string | null }>(rows: R[], apply: (r: R) => void) => {
    for (const r of rows) {
      seen.add(r.id);
      n++;
      apply(r);
    }
  };
  switch (entity) {
    case 'tasks':
      each(db.select().from(tasks).where(pick(tasks.id)).all(), (t) =>
        t.deletedAt
          ? deleteFtsDoc(db, 'task', t.id)
          : upsertFtsDoc(db, 'task', t.id, join(t.title, t.nextAction, t.doneWhen)),
      );
      break;
    case 'goals':
      each(db.select().from(goals).where(pick(goals.id)).all(), (g) =>
        g.deletedAt
          ? deleteFtsDoc(db, 'goal', g.id)
          : upsertFtsDoc(db, 'goal', g.id, join(g.title, g.outcomeDefinition)),
      );
      break;
    case 'inbox_items':
      each(db.select().from(inboxItems).where(pick(inboxItems.id)).all(), (i) => {
        if (i.deletedAt) {
          deleteFtsDoc(db, 'inbox_item', i.id);
          deleteFtsDoc(db, 'transcript', i.id);
        } else {
          upsertFtsDoc(db, 'inbox_item', i.id, join(i.rawText, i.originalName));
          upsertFtsDoc(db, 'transcript', i.id, join(i.transcript));
        }
      });
      break;
    case 'checkins':
      each(db.select().from(checkins).where(pick(checkins.id)).all(), (c) =>
        c.deletedAt
          ? deleteFtsDoc(db, 'checkin', c.id)
          : upsertFtsDoc(db, 'checkin', c.id, join(c.rawText, c.doingText, c.nextIntent, c.aiFeedback)),
      );
      break;
    case 'reviews':
      each(db.select().from(reviews).where(pick(reviews.id)).all(), (r) =>
        r.deletedAt ? deleteFtsDoc(db, 'review', r.id) : upsertFtsDoc(db, 'review', r.id, join(r.aiText)),
      );
      break;
    case 'ai_messages':
      each(db.select().from(aiMessages).where(pick(aiMessages.id)).all(), (m) =>
        m.deletedAt
          ? deleteFtsDoc(db, 'ai_message', m.id)
          : upsertFtsDoc(
              db,
              'ai_message',
              m.id,
              join(
                m.text,
                ...m.cards.map((c) => (c.kind === 'rows' ? c.rows.map((r) => r.title).join(' ') : null)),
              ),
            ),
      );
      break;
  }
  // rows that no longer exist (an undone insert is hard-deleted)
  const types: Record<Indexed, string[]> = {
    tasks: ['task'],
    goals: ['goal'],
    inbox_items: ['inbox_item', 'transcript'],
    checkins: ['checkin'],
    reviews: ['review'],
    ai_messages: ['ai_message'],
  };
  for (const id of ids ?? []) if (!seen.has(id)) for (const t of types[entity]) deleteFtsDoc(db, t, id);
  return n;
}

/** Bring the index up to date. Must run outside a transaction (it opens its own). */
export function syncSearchIndex(db: Db): { indexed: number } {
  const since = watermarks.get(db);
  let indexed = 0;
  let newest = since;
  db.transaction((t) => {
    const tx = t as unknown as Db;
    newest =
      tx
        .select({ m: max(changeLog.id) })
        .from(changeLog)
        .get()?.m ??
      since ??
      '';
    if (since === undefined) {
      tx.run(sql`DELETE FROM fts_docs`);
      for (const e of INDEXED) indexed += indexRows(tx, e, null);
      return;
    }
    if (newest <= since) return;
    const changed = tx
      .selectDistinct({ entity: changeLog.entity, id: changeLog.entityId })
      .from(changeLog)
      .where(and(gt(changeLog.id, since), inArray(changeLog.entity, [...INDEXED])))
      .all();
    for (const e of INDEXED) {
      const ids = changed.filter((c) => c.entity === e).map((c) => c.id);
      if (ids.length) indexed += indexRows(tx, e, ids);
    }
  });
  watermarks.set(db, newest ?? '');
  return { indexed };
}
