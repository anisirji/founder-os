import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { getPlatform } from '../../platform';

const command = defineCommand({
  name: 'close_quick_checkin',
  description: 'Close the Quick Check-in mini window.',
  input: z.object({}),
  output: z.object({ closed: z.literal(true) }),
  mutates: false,
  exposeToAi: false,
  run() {
    getPlatform().closeQuickCheckin();
    return { closed: true as const };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    close_quick_checkin: typeof command;
  }
}
