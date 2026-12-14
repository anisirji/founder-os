import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { getPlatform } from '../../platform';
import { secretName } from './secret_names';

/**
 * Stores a secret with safeStorage. Deliberately `mutates: false`: secrets live outside the DB and must
 * never reach change_log, AI tools or MCP. The value is never returned or logged.
 */
const command = defineCommand({
  name: 'set_secret',
  description: 'Store a secret (API key, token) encrypted in the Keychain.',
  input: z.object({ name: secretName, value: z.string().min(1).max(10_000) }),
  output: z.object({ name: z.string(), stored: z.literal(true) }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run(ctx, input) {
    const secrets = getPlatform().secrets;
    if (!secrets.isAvailable()) throw new CommandError('unavailable', 'Secure storage is not available');
    secrets.set(input.name, input.value.trim());
    ctx.emit('secrets:changed', { name: input.name });
    return { name: input.name, stored: true as const };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    set_secret: typeof command;
  }
}
