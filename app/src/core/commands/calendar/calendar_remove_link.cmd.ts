import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { calendarLinks } from '../../db/schema';

/** Forget a Google calendar (deselected or gone). Internal. */
const command = defineCommand({
  name: 'calendar_remove_link',
  description: 'Forget a Google calendar (internal sync).',
  input: z.object({ calendarId: z.string().min(1) }),
  output: z.object({ removed: z.boolean() }),
  mutates: true,
  exposeToAi: false,
  run(ctx, input) {
    const row = ctx.db
      .select()
      .from(calendarLinks)
      .where(
        and(
          eq(calendarLinks.provider, 'google'),
          eq(calendarLinks.calendarId, input.calendarId),
          isNull(calendarLinks.deletedAt),
        ),
      )
      .get();
    if (!row) return { removed: false };
    ctx.softDelete(calendarLinks, row.id);
    return { removed: true };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    calendar_remove_link: typeof command;
  }
}
