import { existsSync } from 'node:fs';
import { isAbsolute, relative } from 'node:path';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { getConnectPorts } from '../../importexport/runtimePort';
import { getPlatform } from '../../platform';

/** Show an export or backup in Finder (only paths inside the app's data folder). */
const command = defineCommand({
  name: 'reveal_in_finder',
  description: 'Show an exported file or backup in Finder.',
  input: z.object({ path: z.string().min(1) }),
  output: z.object({ revealed: z.boolean() }),
  mutates: false,
  exposeToAi: false,
  run(_ctx, input) {
    const rel = relative(getPlatform().paths.userData, input.path);
    if (!isAbsolute(input.path) || rel.startsWith('..') || isAbsolute(rel))
      throw new CommandError(
        'validation_error',
        'Only files in the Founder OS data folder can be shown',
        'path',
      );
    if (!existsSync(input.path)) throw new CommandError('not_found', 'File not found', 'path');
    const reveal = getConnectPorts().revealPath;
    reveal?.(input.path);
    return { revealed: !!reveal };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    reveal_in_finder: typeof command;
  }
}
