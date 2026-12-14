import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { pendingCheckin } from '../../checkins/ops';
import { checkinView, checkinViewSchema } from './schemas';

const command = defineCommand({
  name: 'get_pending_checkin',
  description:
    'The check-in waiting for an answer (at most one), with planned block, recorded and untracked minutes for its period.',
  input: z.object({}),
  output: z.object({ now: z.string(), checkin: checkinViewSchema.nullable() }),
  mutates: false,
  exposeToAi: true,
  run(ctx) {
    const c = pendingCheckin(ctx.db);
    return { now: ctx.nowIso, checkin: c ? checkinView(ctx.db, c, ctx.now) : null };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_pending_checkin: typeof command;
  }
}
