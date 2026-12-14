import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { extractions, inboxItems } from '../../db/schema';
import { extractionSchema, inboxItemSchema, toExtraction, toInboxItem } from './schemas';

/** One inbox item with its extraction cards. */
const command = defineCommand({
  name: 'get_inbox_item',
  description: 'Get one inbox item with its transcript and proposed/accepted/rejected extractions.',
  input: z.object({ id: z.string() }),
  output: z.object({ item: inboxItemSchema, extractions: z.array(extractionSchema) }),
  mutates: false,
  exposeToAi: true,
  run(ctx, input) {
    const item = ctx.getOrThrow(inboxItems, input.id);
    const xs = ctx.db
      .select()
      .from(extractions)
      .where(eq(extractions.inboxItemId, item.id))
      .orderBy(asc(extractions.id))
      .all()
      .filter((x) => !x.deletedAt);
    return { item: toInboxItem(item), extractions: xs.map(toExtraction) };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_inbox_item: typeof command;
  }
}
