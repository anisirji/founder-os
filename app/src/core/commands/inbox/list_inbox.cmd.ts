import { and, desc, inArray, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { extractions, inboxItems } from '../../db/schema';
import { inboxItemSchema, toInboxItem } from './schemas';

/** Inbox list, newest first. `open` hides done items. Counts proposed / total extraction cards per item. */
const command = defineCommand({
  name: 'list_inbox',
  description: 'List inbox items (newest first) with their status and number of proposed items.',
  input: z.object({
    filter: z.enum(['open', 'all']).default('open'),
    limit: z.number().int().min(1).max(500).default(200),
  }),
  output: z.array(
    inboxItemSchema.extend({ proposedCount: z.number().int(), extractionCount: z.number().int() }),
  ),
  mutates: false,
  exposeToAi: true,
  run(ctx, input) {
    const rows = ctx.db
      .select()
      .from(inboxItems)
      .where(
        and(
          isNull(inboxItems.deletedAt),
          input.filter === 'open' ? ne(inboxItems.status, 'done') : undefined,
        ),
      )
      .orderBy(desc(inboxItems.createdAt), desc(inboxItems.id))
      .limit(input.limit)
      .all();
    const counts = rows.length
      ? ctx.db
          .select({
            id: extractions.inboxItemId,
            total: sql<number>`count(*)`,
            proposed: sql<number>`sum(case when ${extractions.status} = 'proposed' then 1 else 0 end)`,
          })
          .from(extractions)
          .where(
            inArray(
              extractions.inboxItemId,
              rows.map((r) => r.id),
            ),
          )
          .groupBy(extractions.inboxItemId)
          .all()
      : [];
    const byId = new Map(counts.map((c) => [c.id, c]));
    return rows.map((r) => ({
      ...toInboxItem(r),
      proposedCount: Number(byId.get(r.id)?.proposed ?? 0),
      extractionCount: Number(byId.get(r.id)?.total ?? 0),
    }));
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_inbox: typeof command;
  }
}
