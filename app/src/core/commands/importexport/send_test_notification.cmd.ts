import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { getPlatform } from '../../platform';

/** First run "Allow notifications": shows one plain notification so macOS asks for permission. */
const command = defineCommand({
  name: 'send_test_notification',
  description: 'Show a test notification.',
  input: z.object({}),
  output: z.object({ sent: z.literal(true) }),
  mutates: false,
  exposeToAi: false,
  run() {
    getPlatform().notify({
      title: 'Founder OS',
      body: 'Notifications are on. Check-ins will appear like this.',
    });
    return { sent: true as const };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    send_test_notification: typeof command;
  }
}
