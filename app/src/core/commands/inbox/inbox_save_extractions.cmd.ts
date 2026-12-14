import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { EXTRACTION_TYPES, extractions, inboxItems } from '../../db/schema';
import { fingerprintOf } from '../../inbox/extractions';
import { requireSystem } from './internal';

/**
 * Internal (inbox.process worker): store proposed extractions. Dedupe (SPEC §7.5): a draft whose fingerprint
 * already exists for this item — proposed, accepted or rejected — is skipped, so reprocessing never repeats
 * an accepted (or rejected) card. The UNIQUE index on `extractions.fingerprint` backs this up.
 */
const command = defineCommand({
  name: 'inbox_save_extractions',
  description: 'Internal: store proposed extractions for an inbox item (deduped by fingerprint).',
  input: z.object({
    inboxItemId: z.string(),
    items: z
      .array(
        z.object({
          type: z.enum(EXTRACTION_TYPES),
          title: z.string().min(1).max(500),
          payload: z.record(z.string(), z.unknown()),
        }),
      )
      .max(100),
  }),
  output: z.object({ created: z.array(z.string()), skipped: z.number().int() }),
  mutates: true,
  exposeToAi: false,
  exposeToMcp: false,
  run(ctx, input) {
    requireSystem(ctx);
    ctx.getOrThrow(inboxItems, input.inboxItemId);
    const existing = new Set(
      ctx.db
        .select({ fp: extractions.fingerprint })
        .from(extractions)
        .where(eq(extractions.inboxItemId, input.inboxItemId))
        .all()
        .map((r) => r.fp),
    );
    const created: string[] = [];
    let skipped = 0;
    for (const item of input.items) {
      const fingerprint = fingerprintOf(item.type, item.title, input.inboxItemId);
      if (existing.has(fingerprint)) {
        skipped++;
        continue;
      }
      existing.add(fingerprint);
      const row = ctx.insert(extractions, {
        inboxItemId: input.inboxItemId,
        type: item.type,
        payload: { ...item.payload, title: item.title },
        status: 'proposed',
        fingerprint,
      });
      created.push(row.id);
    }
    return { created, skipped };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    inbox_save_extractions: typeof command;
  }
}
