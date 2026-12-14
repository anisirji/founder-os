import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { planBlocks } from '../../db/schema';

/** Cancelled/removed Google event → soft-delete its block. No-op when absent. Internal. */
const command = defineCommand({
  name: 'calendar_delete_google_block',
  description: 'Remove a synced Google Calendar block (internal sync).',
  input: z.object({ calendarId: z.string().min(1), eventId: z.string().min(1) }),
  output: z.object({ deleted: z.number() }),
  mutates: true,
  exposeToAi: false,
  run(ctx, input) {
    const rows = ctx.db
      .select()
      .from(planBlocks)
      .where(
        and(
          isNull(planBlocks.deletedAt),
          eq(planBlocks.calendarSource, 'google'),
          eq(planBlocks.externalCalendarId, input.calendarId),
          eq(planBlocks.externalEventId, input.eventId),
        ),
      )
      .all();
    for (const r of rows) ctx.softDelete(planBlocks, r.id);
    return { deleted: rows.length };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    calendar_delete_google_block: typeof command;
  }
}
