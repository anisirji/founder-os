import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { checkins } from '../../db/schema';
import { getPlatform } from '../../platform';
import { pendingCheckin } from '../../checkins/ops';

/** Skip closes the period like an answer (logic README resolution 14), so it is not asked again. */
const command = defineCommand({
  name: 'skip_checkin',
  description: 'Skip the pending check-in (its period is closed without recording anything).',
  input: z.object({ checkinId: z.string().min(1).optional() }),
  output: z.object({ checkinId: z.string(), status: z.literal('skipped') }),
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const c = input.checkinId ? ctx.getOrThrow(checkins, input.checkinId) : pendingCheckin(ctx.db);
    if (!c) throw new CommandError('not_found', 'No pending check-in');
    if (c.status !== 'pending') throw new CommandError('conflict', `Check-in is ${c.status}, not pending`);
    ctx.update(checkins, c.id, { status: 'skipped', answeredAt: ctx.nowIso });
    ctx.afterCommit(() => getPlatform().closeQuickCheckin());
    return { checkinId: c.id, status: 'skipped' as const };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    skip_checkin: typeof command;
  }
}
