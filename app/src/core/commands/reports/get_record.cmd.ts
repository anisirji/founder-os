import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import {
  activityIntervals,
  checkins,
  goalProgress,
  goals,
  inboxItems,
  planBlocks,
  reviews,
  sessions,
  tasks,
} from '../../db/schema';

const TABLES = {
  interval: activityIntervals,
  block: planBlocks,
  checkin: checkins,
  session: sessions,
  task: tasks,
  goal: goals,
  goal_progress: goalProgress,
  inbox_item: inboxItems,
  review: reviews,
} as const;

const HIDDEN = new Set(['attachmentPath', 'previewPath', 'sha256']);

/** One record behind a report number or review claim (evidence links). Read-only. */
const command = defineCommand({
  name: 'get_record',
  description:
    'Fetch one record (interval, block, check-in, session, task, goal, progress, inbox item, review) by id.',
  input: z.object({
    type: z.enum(Object.keys(TABLES) as [keyof typeof TABLES, ...(keyof typeof TABLES)[]]),
    id: z.string().min(1),
  }),
  output: z.object({
    type: z.string(),
    id: z.string(),
    title: z.string(),
    deleted: z.boolean(),
    fields: z.record(z.string(), z.unknown()),
  }),
  mutates: false,
  exposeToAi: true,
  run(ctx, input) {
    const table = TABLES[input.type];
    const row = ctx.db.select().from(table).where(eq(table.id, input.id)).get() as
      Record<string, unknown> | undefined;
    if (!row) throw new CommandError('not_found', `No ${input.type} ${input.id}`, 'id');
    const title =
      (row.title as string | undefined) ??
      (row.label as string | undefined) ??
      (row.rawText as string | undefined) ??
      (row.note as string | undefined) ??
      (row.aiText as string | undefined) ??
      input.type;
    const fields = Object.fromEntries(Object.entries(row).filter(([k]) => !HIDDEN.has(k)));
    return {
      type: input.type,
      id: input.id,
      title: String(title).split('\n')[0]!.slice(0, 120),
      deleted: !!row.deletedAt,
      fields,
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_record: typeof command;
  }
}
