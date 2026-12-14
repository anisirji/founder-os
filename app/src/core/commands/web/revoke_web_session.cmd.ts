import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { webController } from './_web';

/** Sign one browser out of the web version (its cookie stops working at once). */
const command = defineCommand({
  name: 'revoke_web_session',
  description: 'Sign a browser out of the web version.',
  input: z.object({ id: z.string().min(1) }),
  output: z.object({ revoked: z.literal(true) }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run(ctx, input) {
    if (ctx.actor !== 'user') throw new CommandError('forbidden', 'Only the owner can sign browsers out');
    if (!webController().revokeSession(input.id))
      throw new CommandError('not_found', 'Unknown or ended session');
    return { revoked: true as const };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    revoke_web_session: typeof command;
  }
}
