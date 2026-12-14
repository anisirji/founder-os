import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { getPlatform } from '../../platform';
import { secretName } from './secret_names';

/**
 * Which secrets are set (booleans only — values never leave main). `needs_reentry`: stored but no longer
 * decryptable (e.g. saved before the app was renamed, under the old Keychain item) — Settings asks for them again.
 */
const command = defineCommand({
  name: 'get_secret_status',
  description: 'Report whether the named secrets are stored.',
  input: z.object({ names: z.array(secretName).min(1) }),
  output: z.object({
    available: z.boolean(),
    secrets: z.record(z.string(), z.boolean()),
    needs_reentry: z.record(z.string(), z.boolean()),
  }),
  mutates: false,
  exposeToAi: false,
  run(_ctx, input) {
    const s = getPlatform().secrets;
    return {
      available: s.isAvailable(),
      secrets: Object.fromEntries(input.names.map((n) => [n, s.has(n)])),
      needs_reentry: Object.fromEntries(input.names.map((n) => [n, s.needsReentry?.(n) ?? false])),
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_secret_status: typeof command;
  }
}
