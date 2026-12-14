import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { planBlocks } from '../../db/schema';

/** Stores the "Founder OS" calendar event id of a published local block. No-op if the block is gone. Internal. */
const command = defineCommand({
  name: 'calendar_set_external_event_id',
  description: 'Link a published local block to its Google event (internal sync).',
  input: z.object({ blockId: z.string().min(1), eventId: z.string().min(1).nullable() }),
  output: z.object({ updated: z.boolean() }),
  mutates: true,
  exposeToAi: false,
  run(ctx, input) {
    const row = ctx.db
      .select()
      .from(planBlocks)
      .where(and(eq(planBlocks.id, input.blockId), isNull(planBlocks.deletedAt)))
      .get();
    if (!row) return { updated: false };
    ctx.update(planBlocks, row.id, { externalEventId: input.eventId });
    return { updated: true };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    calendar_set_external_event_id: typeof command;
  }
}
