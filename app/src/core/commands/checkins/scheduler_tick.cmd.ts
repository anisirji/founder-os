import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { runCheckinTick } from '../../checkins/ops';
import { isoInstant } from '../../activity/rows';

/**
 * One tick of the check-in state machine (SPEC §5.1–5.2), run by the scheduler every 30 s as actor
 * `system`. Everything is recomputed from the DB, so restarts neither duplicate nor lose check-ins.
 * Notifications and the mini window are the scheduler's job (it reads `createdCheckinId`).
 */
const command = defineCommand({
  name: 'scheduler_tick',
  description: 'Internal: advance the check-in state machine (create due check-ins, mark missed ones).',
  input: z.object({
    /** no check-in for a slot before this instant (the app's first run) */
    notBefore: isoInstant().optional(),
  }),
  output: z.object({
    outcome: z.string(),
    createdCheckinId: z.string().nullable(),
    missedIds: z.array(z.string()),
    suppressed: z.object({ dueAt: z.string(), reason: z.string(), blockId: z.string() }).nullable(),
  }),
  mutates: true,
  exposeToAi: false,
  run(ctx, input) {
    return runCheckinTick(ctx, { notBefore: input.notBefore });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    scheduler_tick: typeof command;
  }
}
