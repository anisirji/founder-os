import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { getPlatform } from '../../platform';
import { secretName } from './secret_names';

const command = defineCommand({
  name: 'delete_secret',
  description: 'Remove a stored secret.',
  input: z.object({ name: secretName }),
  output: z.object({ name: z.string(), deleted: z.boolean() }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run(ctx, input) {
    const secrets = getPlatform().secrets;
    const had = secrets.has(input.name);
    secrets.delete(input.name);
    ctx.emit('secrets:changed', { name: input.name });
    return { name: input.name, deleted: had };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    delete_secret: typeof command;
  }
}
