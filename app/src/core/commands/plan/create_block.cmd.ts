import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { isoDateTime } from '../../bus/zod';
import { BLOCK_KINDS, CALENDAR_SOURCES } from '../../db/schema';
import { blockOut, getBlockRow, projectInfo, timezoneOf } from '../../plan/blocks';
import { applySchedule } from '../../plan/schedule';
import { blockSchema } from './schemas';

const command = defineCommand({
  name: 'create_block',
  description:
    'Create a plan block (time slot) on the timeline; it must not overlap another current block. Title defaults to the linked task.',
  input: z.object({
    title: z.string().trim().min(1).max(200).optional(),
    taskId: z.string().optional(),
    projectId: z.string().nullable().optional(),
    startAt: isoDateTime().describe('UTC ISO start'),
    endAt: isoDateTime().describe('UTC ISO end'),
    kind: z.enum(BLOCK_KINDS).default('flexible'),
    protected: z.boolean().default(false),
    reason: z.string().trim().max(300).optional(),
    templateId: z.string().nullable().optional(),
    publishToGoogle: z.boolean().optional(),
    /** calendar sync / import only */
    calendarSource: z.enum(CALENDAR_SOURCES).optional(),
    externalEventId: z.string().nullable().optional(),
    externalCalendarId: z.string().nullable().optional(),
  }),
  output: blockSchema,
  mutates: true,
  exposeToAi: true,
  exposeToMcp: true,
  run(ctx, input) {
    const { reason, ...change } = input;
    const res = applySchedule(ctx, { upserts: [change], deletes: [] }, { reason: reason ?? 'Block created' });
    const row = getBlockRow(ctx.db, res.created[0]!)!;
    return blockOut(row, timezoneOf(ctx.db), projectInfo(ctx.db));
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    create_block: typeof command;
  }
}
