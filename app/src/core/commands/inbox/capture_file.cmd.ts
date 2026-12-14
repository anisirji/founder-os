import { defineCommand } from '../../bus/types';
import { captureBinary } from '../../inbox/binary';
import { binaryCaptureInput, captureOutput } from './schemas';

const command = defineCommand({
  name: 'capture_file',
  description: 'Add any file to the Inbox; audio and images are detected and handled as such.',
  input: binaryCaptureInput,
  output: captureOutput,
  mutates: true,
  exposeToAi: false,
  run(ctx, input) {
    return captureBinary(ctx, input, ['audio', 'image', 'file']);
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    capture_file: typeof command;
  }
}
