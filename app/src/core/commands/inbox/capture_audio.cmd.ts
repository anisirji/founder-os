import { defineCommand } from '../../bus/types';
import { captureBinary } from '../../inbox/binary';
import { binaryCaptureInput, captureOutput } from './schemas';

const command = defineCommand({
  name: 'capture_audio',
  description: 'Add a voice note or audio file to the Inbox (transcribed with OpenAI, then processed).',
  input: binaryCaptureInput,
  output: captureOutput,
  mutates: true,
  exposeToAi: false,
  run(ctx, input) {
    return captureBinary(ctx, input, ['audio']);
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    capture_audio: typeof command;
  }
}
