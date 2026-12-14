import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { changeLog, planBlocks, planRevisions, tasks } from '../../db/schema';
import { blockOut, getBlockRow, projectInfo, timezoneOf } from '../../plan/blocks';
import { blockSchema, revisionSchema } from './schemas';

const TRACKED = [
  'title',
  'projectId',
  'taskId',
  'startAt',
  'endAt',
  'kind',
  'protected',
  'supersededBy',
  'deletedAt',
  'snoozedUntil',
] as const;

/**
 * Everything behind one block for the Timeline details panel: the version chain (original → current),
 * the plan revisions that produced each version, the linked task, and the change log of every version.
 */
const command = defineCommand({
  name: 'get_block_history',
  description: 'Get a plan block with all its versions, the revisions that changed it and its change log.',
  input: z.object({ id: z.string() }),
  output: z.object({
    block: blockSchema,
    currentId: z.string().nullable(),
    versions: z.array(blockSchema),
    revisions: z.array(revisionSchema),
    task: z.object({ id: z.string(), title: z.string(), status: z.string() }).nullable(),
    changes: z.array(
      z.object({
        id: z.string(),
        at: z.string(),
        actor: z.string(),
        command: z.string(),
        entityId: z.string(),
        op: z.enum(['insert', 'update', 'delete']),
        fields: z.array(z.object({ field: z.string(), before: z.unknown(), after: z.unknown() })),
        undone: z.boolean(),
      }),
    ),
  }),
  mutates: false,
  exposeToAi: true,
  run(ctx, input) {
    const row = getBlockRow(ctx.db, input.id);
    if (!row) throw new CommandError('not_found', `Block ${input.id} not found`);
    const tz = timezoneOf(ctx.db);
    const names = projectInfo(ctx.db);

    // Walk back to the original, then forward to the newest version.
    const chain = [row];
    for (let cur = row, i = 0; i < 200; i++) {
      const prev = ctx.db.select().from(planBlocks).where(eq(planBlocks.supersededBy, cur.id)).get();
      if (!prev) break;
      chain.unshift(prev);
      cur = prev;
    }
    for (let cur = row, i = 0; cur.supersededBy && i < 200; i++) {
      const next = getBlockRow(ctx.db, cur.supersededBy);
      if (!next) break;
      chain.push(next);
      cur = next;
    }
    const last = chain[chain.length - 1]!;
    const currentId = !last.supersededBy && !last.deletedAt ? last.id : null;
    const ids = chain.map((b) => b.id);
    const revIds = [...new Set(chain.map((b) => b.revisionId).filter((x): x is string => !!x))];
    const revisions = revIds.length
      ? ctx.db
          .select()
          .from(planRevisions)
          .where(inArray(planRevisions.id, revIds))
          .orderBy(asc(planRevisions.id))
          .all()
      : [];
    const task = row.taskId
      ? (ctx.db
          .select({ id: tasks.id, title: tasks.title, status: tasks.status })
          .from(tasks)
          .where(eq(tasks.id, row.taskId))
          .get() ?? null)
      : null;
    const log = ctx.db
      .select()
      .from(changeLog)
      .where(and(eq(changeLog.entity, 'plan_blocks'), inArray(changeLog.entityId, ids)))
      .orderBy(asc(changeLog.id))
      .all();
    return {
      block: blockOut(row, tz, names),
      currentId,
      versions: chain.map((b) => blockOut(b, tz, names)),
      revisions: revisions.map((r) => ({
        id: r.id,
        date: r.date,
        reason: r.reason,
        actor: r.actor,
        createdAt: r.createdAt,
      })),
      task,
      changes: log.map((c) => {
        const before = (c.before ?? {}) as Record<string, unknown>;
        const after = (c.after ?? {}) as Record<string, unknown>;
        const op: 'insert' | 'update' | 'delete' = !c.before ? 'insert' : !c.after ? 'delete' : 'update';
        return {
          id: c.id,
          at: c.at,
          actor: c.actor,
          command: c.command,
          entityId: c.entityId,
          op,
          fields:
            op === 'update'
              ? TRACKED.filter(
                  (f) => JSON.stringify(before[f] ?? null) !== JSON.stringify(after[f] ?? null),
                ).map((f) => ({ field: f, before: before[f] ?? null, after: after[f] ?? null }))
              : [],
          undone: !!c.undoneBy,
        };
      }),
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_block_history: typeof command;
  }
}
