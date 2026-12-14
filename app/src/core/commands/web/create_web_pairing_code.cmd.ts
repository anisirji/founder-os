import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { webRequestContext } from '../../web/context';
import { webController } from './_web';

/**
 * A one-time pairing code (10 minutes, single use) that lets one new browser register a passkey (DECISIONS §35).
 * Created by the owner in the desktop app, or from a browser that is already signed in with a passkey.
 * Never an AI or MCP tool.
 */
const command = defineCommand({
  name: 'create_web_pairing_code',
  description: 'Create a one-time code to add a new device to the web version.',
  input: z.object({}),
  output: z.object({ code: z.string(), expiresAt: z.string() }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run(ctx) {
    if (ctx.actor !== 'user') throw new CommandError('forbidden', 'Only the owner can add devices');
    return webController().createPairingCode(webRequestContext() ? 'session' : 'desktop');
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    create_web_pairing_code: typeof command;
  }
}
