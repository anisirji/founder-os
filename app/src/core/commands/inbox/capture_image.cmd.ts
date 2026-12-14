import { defineCommand } from '../../bus/types';
import { captureBinary } from '../../inbox/binary';
import { binaryCaptureInput, captureOutput } from './schemas';

const command = defineCommand({
  name: 'capture_image',
  description: 'Add a screenshot or photo to the Inbox (read with the AI provider, then processed).',
  input: binaryCaptureInput,
  output: captureOutput,
  mutates: true,
  exposeToAi: false,
  run(ctx, input) {
    return captureBinary(ctx, input, ['image']);
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    capture_image: typeof command;
  }
}
