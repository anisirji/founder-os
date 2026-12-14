import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { planBlocks } from '../../db/schema';

/** Google event → protected meeting block (calendar_source google). Idempotent per (calendar, event). Internal. */
const command = defineCommand({
  name: 'calendar_upsert_google_block',
  description: 'Insert or update a Google Calendar meeting block (internal sync).',
  input: z.object({
    calendarId: z.string().min(1),
    eventId: z.string().min(1),
    title: z.string().min(1).max(500),
    startAt: z.iso.datetime(),
    endAt: z.iso.datetime(),
  }),
  output: z.object({ id: z.string(), created: z.boolean() }),
  mutates: true,
  exposeToAi: false,
  run(ctx, input) {
    const existing = ctx.db
      .select()
      .from(planBlocks)
      .where(
        and(
          isNull(planBlocks.deletedAt),
          isNull(planBlocks.supersededBy),
          eq(planBlocks.externalCalendarId, input.calendarId),
          eq(planBlocks.externalEventId, input.eventId),
        ),
      )
      .get();
    const patch = { title: input.title, startAt: input.startAt, endAt: input.endAt };
    if (existing) {
      ctx.update(planBlocks, existing.id, patch);
      return { id: existing.id, created: false };
    }
    const row = ctx.insert(planBlocks, {
      ...patch,
      kind: 'meeting',
      protected: true,
      calendarSource: 'google',
      externalCalendarId: input.calendarId,
      externalEventId: input.eventId,
    });
    return { id: row.id, created: true };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    calendar_upsert_google_block: typeof command;
  }
}
