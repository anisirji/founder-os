import { and, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { searchFts } from '../../db/fts';
import { checkins, goals, inboxItems, reviews, tasks } from '../../db/schema';
import { SEARCH_TYPES, syncSearchIndex, type SearchType } from '../../reports/searchIndex';
import { aiMessages, aiThreads } from '../../db/tables/chat';

/** Full-text search over tasks, goals, inbox text, transcripts, check-in answers and review narration (FTS5). */
const command = defineCommand({
  name: 'search_history',
  description:
    'Search past records by text: tasks, goals, inbox notes, voice transcripts, check-in answers, reviews and past chat messages. Returns matching record ids with a snippet.',
  input: z.object({
    query: z.string().trim().min(1, 'Type something to search for').max(200),
    types: z.array(z.enum(SEARCH_TYPES)).optional(),
    limit: z.number().int().min(1).max(100).default(20),
  }),
  output: z.object({
    query: z.string(),
    hits: z.array(
      z.object({
        ref_type: z.enum(SEARCH_TYPES),
        ref_id: z.string(),
        title: z.string(),
        snippet: z.string(),
        at: z.string().nullable(),
        rank: z.number(),
      }),
    ),
  }),
  mutates: false,
  exposeToAi: true,
  exposeToMcp: true,
  run(ctx, input) {
    syncSearchIndex(ctx.db);
    const raw = searchFts(ctx.db, input.query, { refTypes: input.types, limit: input.limit });
    const ids = (t: SearchType) => raw.filter((h) => h.refType === t).map((h) => h.refId);
    const meta = new Map<string, { title: string; at: string | null }>();
    const put = (type: string, id: string, title: string, at: string | null) =>
      meta.set(`${type}:${id}`, { title, at });
    const want = (t: SearchType) => ids(t).length > 0;
    if (want('task'))
      for (const r of ctx.db
        .select()
        .from(tasks)
        .where(and(isNull(tasks.deletedAt), inArray(tasks.id, ids('task'))))
        .all())
        put('task', r.id, r.title, r.completedAt ?? r.createdAt);
    if (want('goal'))
      for (const r of ctx.db
        .select()
        .from(goals)
        .where(and(isNull(goals.deletedAt), inArray(goals.id, ids('goal'))))
        .all())
        put('goal', r.id, r.title, r.createdAt);
    const inboxIds = [...ids('inbox_item'), ...ids('transcript')];
    if (inboxIds.length)
      for (const r of ctx.db
        .select()
        .from(inboxItems)
        .where(and(isNull(inboxItems.deletedAt), inArray(inboxItems.id, inboxIds)))
        .all()) {
        const title = (r.rawText ?? r.originalName ?? `${r.kind} capture`).split('\n')[0]!.slice(0, 80);
        put('inbox_item', r.id, title, r.createdAt);
        put('transcript', r.id, `Transcript: ${title}`, r.createdAt);
      }
    if (want('checkin'))
      for (const r of ctx.db
        .select()
        .from(checkins)
        .where(and(isNull(checkins.deletedAt), inArray(checkins.id, ids('checkin'))))
        .all())
        put(
          'checkin',
          r.id,
          `Check-in ${r.periodStart.slice(0, 16).replace('T', ' ')} UTC`,
          r.answeredAt ?? r.dueAt,
        );
    if (want('review'))
      for (const r of ctx.db
        .select()
        .from(reviews)
        .where(and(isNull(reviews.deletedAt), inArray(reviews.id, ids('review'))))
        .all())
        put('review', r.id, `${r.period === 'week' ? 'Weekly' : 'Daily'} review ${r.start}`, r.updatedAt);
    if (want('ai_message')) {
      const msgs = ctx.db
        .select()
        .from(aiMessages)
        .where(and(isNull(aiMessages.deletedAt), inArray(aiMessages.id, ids('ai_message'))))
        .all();
      const threads = new Map(
        msgs.length
          ? ctx.db
              .select()
              .from(aiThreads)
              .where(
                and(
                  isNull(aiThreads.deletedAt),
                  inArray(aiThreads.id, [...new Set(msgs.map((m) => m.threadId))]),
                ),
              )
              .all()
              .map((t) => [t.id, t.title])
          : [],
      );
      for (const m of msgs)
        if (threads.has(m.threadId))
          put('ai_message', m.id, `Chat: ${threads.get(m.threadId)!}`, m.createdAt);
    }
    // FTS rows are derived data: drop hits whose record is missing or soft-deleted (e.g. just undone).
    return {
      query: input.query,
      hits: raw
        .filter((h) => meta.has(`${h.refType}:${h.refId}`))
        .map((h) => ({
          ref_type: h.refType as SearchType,
          ref_id: h.refId,
          title: meta.get(`${h.refType}:${h.refId}`)?.title ?? h.refId,
          snippet: h.snippet,
          at: meta.get(`${h.refType}:${h.refId}`)?.at ?? null,
          rank: h.rank,
        })),
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    search_history: typeof command;
  }
}
