import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { isoDateTime } from '../../bus/zod';
import { planBlocks } from '../../db/schema';
import { addLocalDays, freeSlots, localDateOf, localDayRange } from '../../logic';
import {
  blockOut,
  currentBlocksIn,
  projectInfo,
  timezoneOf,
  toLogicBlock,
  workingHoursOf,
} from '../../plan/blocks';
import { applySchedule } from '../../plan/schedule';
import { blockSchema } from './schemas';

const SEARCH_DAYS = 7;

/**
 * Reschedule a block (DECISIONS §17 "Reschedule"): to `startAt` when given (same duration unless `endAt`),
 * otherwise to the next free slot of the same length after the block's current end, within working hours
 * (today, then the next 7 days). Versioned like move_block.
 */
const command = defineCommand({
  name: 'reschedule_block',
  description:
    'Reschedule a plan block to a given start, or to the next free slot of the same length within working hours.',
  input: z.object({
    id: z.string(),
    startAt: isoDateTime().optional(),
    endAt: isoDateTime().optional(),
    confirmLocked: z.boolean().optional(),
  }),
  output: blockSchema.extend({ previousId: z.string() }),
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const block = ctx.getOrThrow(planBlocks, input.id);
    if (block.supersededBy)
      throw new CommandError('conflict', `"${block.title}" was changed; reschedule the current version`);
    const durMs = Date.parse(block.endAt) - Date.parse(block.startAt);
    let startAt: string;
    let endAt: string;
    if (input.startAt) {
      startAt = new Date(input.startAt).toISOString();
      endAt = input.endAt
        ? new Date(input.endAt).toISOString()
        : new Date(Date.parse(startAt) + durMs).toISOString();
    } else {
      const tz = timezoneOf(ctx.db);
      const wh = workingHoursOf(ctx.db);
      const fromMs = Math.max(Math.ceil(ctx.now.getTime() / 300_000) * 300_000, Date.parse(block.endAt));
      const fromIso = new Date(fromMs).toISOString();
      let found: { start: number } | null = null;
      let date = localDateOf(fromIso, tz);
      for (let i = 0; i <= SEARCH_DAYS && !found; i++, date = addLocalDays(date, 1)) {
        const day = localDayRange(date, tz);
        const dayBlocks = currentBlocksIn(ctx.db, day.start_at, day.end_at)
          .filter((b) => b.id !== block.id)
          .map(toLogicBlock);
        const slot = freeSlots(date, tz, dayBlocks, {
          workingHours: wh,
          notBefore: fromIso,
          minMinutes: 1,
        }).find((s) => s.minutes * 60_000 >= durMs);
        if (slot) found = { start: Date.parse(slot.start_at) };
      }
      if (!found)
        throw new CommandError(
          'conflict',
          `No free slot of ${Math.round(durMs / 60000)} min in the next week`,
        );
      startAt = new Date(found.start).toISOString();
      endAt = new Date(found.start + durMs).toISOString();
    }
    const res = applySchedule(
      ctx,
      { upserts: [{ id: block.id, startAt, endAt }], deletes: [] },
      { reason: 'Block rescheduled', confirmLocked: input.confirmLocked },
    );
    const row = ctx.getOrThrow(planBlocks, res.moved[0]?.toId ?? block.id);
    return { ...blockOut(row, timezoneOf(ctx.db), projectInfo(ctx.db)), previousId: block.id };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    reschedule_block: typeof command;
  }
}
