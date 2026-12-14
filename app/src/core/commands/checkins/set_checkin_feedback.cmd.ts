import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { checkins } from '../../db/schema';

/** Stores the optional one-line AI feedback on an answered check-in (DECISIONS §17; written by the AI domain). */
const command = defineCommand({
  name: 'set_checkin_feedback',
  description: 'Attach a one-line feedback note to a check-in.',
  input: z.object({ checkinId: z.string().min(1), text: z.string().trim().min(1).max(300) }),
  output: z.object({ checkinId: z.string() }),
  mutates: true,
  exposeToAi: false,
  run(ctx, input) {
    ctx.getOrThrow(checkins, input.checkinId);
    ctx.update(checkins, input.checkinId, { aiFeedback: input.text });
    return { checkinId: input.checkinId };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    set_checkin_feedback: typeof command;
  }
}
