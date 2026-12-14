import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { getAllPreferences } from '../../preferences/read';

const command = defineCommand({
  name: 'get_preferences',
  description: 'Read preferences (all, or only the given keys), merged over defaults.',
  input: z.object({ keys: z.array(z.string()).optional() }),
  output: z.record(z.string(), z.unknown()),
  mutates: false,
  exposeToAi: true,
  run(ctx, input) {
    const all = getAllPreferences(ctx.db);
    if (!input.keys) return all;
    return Object.fromEntries(input.keys.map((k) => [k, all[k] ?? null]));
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_preferences: typeof command;
  }
}
