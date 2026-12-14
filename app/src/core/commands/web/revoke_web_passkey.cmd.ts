import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { webController } from './_web';

/** Remove a passkey: that device can no longer sign in, and its open sessions end. */
const command = defineCommand({
  name: 'revoke_web_passkey',
  description: 'Remove a web passkey and sign its device out.',
  input: z.object({ id: z.string().min(1) }),
  output: z.object({ revoked: z.literal(true) }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run(ctx, input) {
    if (ctx.actor !== 'user') throw new CommandError('forbidden', 'Only the owner can remove passkeys');
    if (!webController().revokePasskey(input.id)) throw new CommandError('not_found', 'Unknown passkey');
    return { revoked: true as const };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    revoke_web_passkey: typeof command;
  }
}
