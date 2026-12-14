import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { bytes } from '../../bus/zod';

/** Health check for the IPC bridge; also proves binary (Uint8Array/ArrayBuffer) inputs survive IPC. */
const command = defineCommand({
  name: 'ping',
  description: 'Health check.',
  input: z.object({ data: bytes().optional() }),
  output: z.object({ pong: z.literal(true), at: z.string(), byteLength: z.number().nullable() }),
  mutates: false,
  exposeToAi: false,
  run(ctx, input) {
    return { pong: true as const, at: ctx.nowIso, byteLength: input.data ? input.data.byteLength : null };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    ping: typeof command;
  }
}
