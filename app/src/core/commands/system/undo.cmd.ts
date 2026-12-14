import { and, desc, eq, isNull, ne } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { stableStringify } from '../../bus/stable';
import { checkUndoGuards } from '../../bus/undoGuards';
import { changeLog } from '../../db/schema';
import { tableByName } from '../../db/registry';

/**
 * Undo = replay the change_log rows of one batch in reverse (SPEC §2.2).
 * Default target: the most recent batch that is not undone, not itself an undo, and not by actor 'system'.
 * Refuses (conflict) when a row has changed since the batch, so later work is never silently clobbered.
 */
const command = defineCommand({
  name: 'undo',
  description: 'Undo the most recent change batch (or a specific batch by id).',
  input: z.object({ batchId: z.string().optional() }),
  output: z.object({
    undoneBatchId: z.string(),
    command: z.string(),
    restored: z.number().int(),
  }),
  mutates: true,
  exposeToAi: false,
  exposeToMcp: false,
  run(ctx, input) {
    const target =
      input.batchId ??
      ctx.db
        .select({ batchId: changeLog.batchId })
        .from(changeLog)
        .where(and(isNull(changeLog.undoneBy), ne(changeLog.command, 'undo'), ne(changeLog.actor, 'system')))
        .orderBy(desc(changeLog.id))
        .limit(1)
        .get()?.batchId;
    if (!target) throw new CommandError('nothing_to_undo', 'Nothing to undo');

    const rows = ctx.db
      .select()
      .from(changeLog)
      .where(eq(changeLog.batchId, target))
      .orderBy(desc(changeLog.id))
      .all();
    if (!rows.length) throw new CommandError('not_found', `No changes for batch ${target}`);
    if (rows.some((r) => r.undoneBy))
      throw new CommandError('already_undone', 'That change was already undone');
    const refused = checkUndoGuards(ctx.db, rows);
    if (refused) throw new CommandError('conflict', refused);

    for (const row of rows) {
      const table = tableByName(row.entity) as Parameters<typeof ctx.hardDelete>[0] | undefined;
      if (!table) throw new CommandError('internal', `Unknown entity ${row.entity}`);
      const current = ctx.db.select().from(table).where(eq(table.id, row.entityId)).get();
      const expected = row.after ? stableStringify(row.after) : null;
      const actual = current ? stableStringify(current) : null;
      if (expected !== actual) {
        throw new CommandError('conflict', `Cannot undo: ${row.entity} ${row.entityId} changed afterwards`);
      }
      if (!row.before) ctx.hardDelete(table, row.entityId);
      else if (!row.after) ctx.restoreRow(table, row.before);
      else ctx.replaceRow(table, row.entityId, row.before);
    }

    ctx.db.update(changeLog).set({ undoneBy: ctx.batchId }).where(eq(changeLog.batchId, target)).run();
    return { undoneBatchId: target, command: rows[0]!.command, restored: rows.length };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    undo: typeof command;
  }
}
