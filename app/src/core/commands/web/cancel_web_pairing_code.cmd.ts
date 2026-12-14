import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { webController } from './_web';

/** Throw away the active pairing code. */
const command = defineCommand({
  name: 'cancel_web_pairing_code',
  description: 'Cancel the active web pairing code.',
  input: z.object({}),
  output: z.object({ cancelled: z.literal(true) }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run(ctx) {
    if (ctx.actor !== 'user') throw new CommandError('forbidden', 'Only the owner can change devices');
    webController().cancelPairingCode();
    return { cancelled: true as const };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    cancel_web_pairing_code: typeof command;
  }
}
