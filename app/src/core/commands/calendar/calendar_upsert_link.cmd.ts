import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { calendarLinks } from '../../db/schema';

/** calendar_links row (selection, sync token, window) for one Google calendar. Internal. */
const command = defineCommand({
  name: 'calendar_upsert_link',
  description: 'Store sync state for a Google calendar (internal sync).',
  input: z.object({
    provider: z.literal('google').default('google'),
    calendarId: z.string().min(1),
    role: z.enum(['read', 'publish']),
    summary: z.string().nullable().default(null),
    syncToken: z.string().nullable().default(null),
    lastSyncedAt: z.string().nullable().default(null),
    windowStart: z.string().nullable().default(null),
    windowEnd: z.string().nullable().default(null),
  }),
  output: z.object({ id: z.string() }),
  mutates: true,
  exposeToAi: false,
  run(ctx, input) {
    const existing = ctx.db
      .select()
      .from(calendarLinks)
      .where(and(eq(calendarLinks.provider, input.provider), eq(calendarLinks.calendarId, input.calendarId)))
      .get();
    const values = {
      role: input.role,
      summary: input.summary,
      syncToken: input.syncToken,
      lastSyncedAt: input.lastSyncedAt,
      windowStart: input.windowStart,
      windowEnd: input.windowEnd,
      selected: true,
    };
    if (existing?.deletedAt)
      return {
        id: ctx.replaceRow(calendarLinks, existing.id, {
          ...existing,
          ...values,
          deletedAt: null,
          updatedAt: ctx.nowIso,
        }).id,
      };
    if (existing) return { id: ctx.update(calendarLinks, existing.id, values).id };
    return {
      id: ctx.insert(calendarLinks, { provider: input.provider, calendarId: input.calendarId, ...values }).id,
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    calendar_upsert_link: typeof command;
  }
}
