import { and, desc, inArray, isNull, like, or } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { searchFts } from '../../db/fts';
import { aiMessages, aiThreads } from '../../db/tables/chat';
import { syncSearchIndex } from '../../reports/searchIndex';
import { threadSchema } from './schemas';

/** Chat history list (newest first); `query` searches titles and message text (FTS). */
const command = defineCommand({
  name: 'chat_list_threads',
  description: 'List chat threads, newest first, optionally filtered by text.',
  input: z.object({
    query: z.string().max(200).optional(),
    limit: z.number().int().min(1).max(200).default(50),
  }),
  output: z.array(threadSchema.extend({ preview: z.string().nullable() })),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run(ctx, input) {
    const q = input.query?.trim();
    let ids: string[] | null = null;
    if (q) {
      syncSearchIndex(ctx.db);
      const hits = searchFts(ctx.db, q, { refTypes: ['ai_message'], limit: 200 }).map((h) => h.refId);
      const viaMsg = hits.length
        ? ctx.db
            .select({ t: aiMessages.threadId })
            .from(aiMessages)
            .where(and(inArray(aiMessages.id, hits), isNull(aiMessages.deletedAt)))
            .all()
            .map((r) => r.t)
        : [];
      ids = [...new Set(viaMsg)];
    }
    const where = [isNull(aiThreads.deletedAt)];
    if (q)
      where.push(or(like(aiThreads.title, `%${q}%`), ...(ids?.length ? [inArray(aiThreads.id, ids)] : []))!);
    const rows = ctx.db
      .select()
      .from(aiThreads)
      .where(and(...where))
      .orderBy(desc(aiThreads.lastMessageAt))
      .limit(input.limit)
      .all();
    const previews = new Map<string, string>();
    if (rows.length) {
      const msgs = ctx.db
        .select({ t: aiMessages.threadId, text: aiMessages.text, at: aiMessages.createdAt })
        .from(aiMessages)
        .where(
          and(
            inArray(
              aiMessages.threadId,
              rows.map((r) => r.id),
            ),
            isNull(aiMessages.deletedAt),
          ),
        )
        .orderBy(desc(aiMessages.createdAt))
        .all();
      for (const m of msgs) if (!previews.has(m.t)) previews.set(m.t, m.text.slice(0, 120));
    }
    return rows.map((t) => ({
      id: t.id,
      title: t.title,
      lastMessageAt: t.lastMessageAt,
      messageCount: t.messageCount,
      createdAt: t.createdAt,
      preview: previews.get(t.id) ?? null,
    }));
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    chat_list_threads: typeof command;
  }
}
