import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { extractions, inboxItems } from '../../db/schema';

/** Mark an inbox item done ("nothing to do"); its remaining proposed cards are rejected. */
const command = defineCommand({
  name: 'dismiss_inbox_item',
  description: 'Mark an inbox item as done without creating anything from its remaining proposals.',
  input: z.object({ id: z.string() }),
  output: z.object({ id: z.string(), rejected: z.number().int() }),
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const item = ctx.getOrThrow(inboxItems, input.id);
    const open = ctx.db
      .select({ id: extractions.id })
      .from(extractions)
      .where(and(eq(extractions.inboxItemId, item.id), eq(extractions.status, 'proposed')))
      .all();
    for (const x of open) ctx.update(extractions, x.id, { status: 'rejected' });
    ctx.update(inboxItems, item.id, { status: 'done', error: null });
    return { id: item.id, rejected: open.length };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    dismiss_inbox_item: typeof command;
  }
}
