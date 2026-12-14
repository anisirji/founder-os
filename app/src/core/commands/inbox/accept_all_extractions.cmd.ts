import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { extractions, inboxItems } from '../../db/schema';
import { acceptExtraction, planAccept } from '../../inbox/accept';

/**
 * "Accept all" on an inbox item: accepts every proposed card in ONE undo batch. Cards that cannot be accepted
 * as they are (an update with no matching goal/task, an event without a time) are skipped and reported.
 */
const command = defineCommand({
  name: 'accept_all_extractions',
  description: 'Accept every proposed extraction of one inbox item.',
  input: z.object({ inboxItemId: z.string() }),
  output: z.object({
    accepted: z.array(z.object({ id: z.string(), createdEntityId: z.string().nullable() })),
    skipped: z.array(z.object({ id: z.string(), reason: z.string() })),
  }),
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    ctx.getOrThrow(inboxItems, input.inboxItemId);
    const open = ctx.db
      .select()
      .from(extractions)
      .where(and(eq(extractions.inboxItemId, input.inboxItemId), eq(extractions.status, 'proposed')))
      .orderBy(asc(extractions.id))
      .all();
    const accepted: { id: string; createdEntityId: string | null }[] = [];
    const skipped: { id: string; reason: string }[] = [];
    for (const x of open) {
      try {
        planAccept(ctx, x, x.payload);
      } catch (e) {
        if (e instanceof CommandError) {
          skipped.push({ id: x.id, reason: e.message });
          continue;
        }
        throw e;
      }
      accepted.push({ id: x.id, createdEntityId: acceptExtraction(ctx, x.id).createdEntityId });
    }
    return { accepted, skipped };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    accept_all_extractions: typeof command;
  }
}
