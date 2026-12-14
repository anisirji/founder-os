import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { requirePort } from './port';

/** The quick capture popup hides itself after saving (or on Esc). */
const command = defineCommand({
  name: 'hide_quick_capture',
  description: 'Hide the quick text capture popup.',
  input: z.object({}),
  output: z.object({ hidden: z.literal(true) }),
  mutates: false,
  exposeToAi: false,
  run() {
    requirePort().hideQuickCapture();
    return { hidden: true as const };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    hide_quick_capture: typeof command;
  }
}
