import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { requirePort } from './port';

/** Tray "Capture thought" / ⌥⇧Space: show the quick text capture popup. */
const command = defineCommand({
  name: 'open_quick_capture',
  description: 'Open the quick text capture popup.',
  input: z.object({}),
  output: z.object({ opened: z.literal(true) }),
  mutates: false,
  exposeToAi: false,
  async run() {
    await requirePort().openQuickCapture();
    return { opened: true as const };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    open_quick_capture: typeof command;
  }
}
