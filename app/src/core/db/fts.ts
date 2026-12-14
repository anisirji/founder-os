import { sql } from 'drizzle-orm';
import type { Db } from './client';

/**
 * FTS5 helpers for the `fts_docs` virtual table (ref_type, ref_id, body).
 * ref_type examples: 'task', 'inbox_item', 'transcript', 'checkin', 'review'.
 * Call these from inside commands (ctx.db) so the index updates in the same transaction.
 */
export function upsertFtsDoc(db: Db, refType: string, refId: string, body: string): void {
  db.run(sql`DELETE FROM fts_docs WHERE ref_type = ${refType} AND ref_id = ${refId}`);
  if (body.trim())
    db.run(sql`INSERT INTO fts_docs (ref_type, ref_id, body) VALUES (${refType}, ${refId}, ${body})`);
}

export function deleteFtsDoc(db: Db, refType: string, refId: string): void {
  db.run(sql`DELETE FROM fts_docs WHERE ref_type = ${refType} AND ref_id = ${refId}`);
}

export interface FtsHit {
  refType: string;
  refId: string;
  snippet: string;
  rank: number;
}

/** Full-text search. `query` uses FTS5 syntax; plain words are AND-ed. */
export function searchFts(
  db: Db,
  query: string,
  opts: { refTypes?: string[]; limit?: number } = {},
): FtsHit[] {
  const limit = opts.limit ?? 20;
  const typeFilter =
    opts.refTypes && opts.refTypes.length
      ? sql` AND ref_type IN (${sql.join(
          opts.refTypes.map((t) => sql`${t}`),
          sql`, `,
        )})`
      : sql``;
  return db.all<FtsHit>(sql`
    SELECT ref_type AS refType, ref_id AS refId,
           snippet(fts_docs, 2, '[', ']', '…', 12) AS snippet, rank
    FROM fts_docs WHERE fts_docs MATCH ${toFtsQuery(query)}${typeFilter}
    ORDER BY rank LIMIT ${limit}`);
}

/** Turns free text into a safe FTS5 query (each token quoted, prefix-matched). */
export function toFtsQuery(text: string): string {
  const tokens = text
    .split(/\s+/)
    .map((t) => t.replace(/"/g, ''))
    .filter(Boolean);
  return tokens.map((t) => `"${t}"*`).join(' ');
}
