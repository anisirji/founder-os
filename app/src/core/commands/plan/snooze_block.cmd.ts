import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { planBlocks } from '../../db/schema';

/** Snooze a block's reminder (DECISIONS §17 "Snooze 10m"). Reminder state only; the plan is unchanged. */
const command = defineCommand({
  name: 'snooze_block',
  description: "Snooze a plan block's reminder for some minutes (default 10). Does not move the block.",
  input: z.object({ id: z.string(), minutes: z.number().int().min(1).max(240).default(10) }),
  output: z.object({ id: z.string(), snoozedUntil: z.string() }),
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const block = ctx.getOrThrow(planBlocks, input.id);
    if (block.supersededBy)
      throw new CommandError('conflict', `"${block.title}" was changed; snooze the current version`);
    const until = new Date(ctx.now.getTime() + input.minutes * 60_000).toISOString();
    ctx.update(planBlocks, block.id, { snoozedUntil: until });
    return { id: block.id, snoozedUntil: until };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    snooze_block: typeof command;
  }
}
