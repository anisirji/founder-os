import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { getPlatform } from '../../platform';
import { webRequestContext } from '../../web/context';

/** Opens the 360×220 always-on-top Quick Check-in window (placeholder until the check-in domain fills it). */
const command = defineCommand({
  name: 'open_quick_checkin',
  description: 'Open the Quick Check-in mini window.',
  input: z.object({ checkinId: z.string().optional() }),
  output: z.object({ opened: z.literal(true) }),
  mutates: false,
  exposeToAi: true,
  run(_ctx, input) {
    // From a web session (e.g. the AI's UI tool in a browser chat) the browser opens its in-page check-in instead.
    if (webRequestContext()) return { opened: true as const };
    getPlatform().openQuickCheckin(input.checkinId ? { checkinId: input.checkinId } : {});
    return { opened: true as const };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    open_quick_checkin: typeof command;
  }
}
