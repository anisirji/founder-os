import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { startSessionNow } from '../../sessions/ops';
import { sessionOut, sessionSchema, startInput } from './schemas';

const command = defineCommand({
  name: 'switch_task',
  description: 'Stop the current timer and start one on another task or project, as one undoable step.',
  input: startInput,
  output: z.object({ session: sessionSchema, stoppedSessionId: z.string().nullable() }),
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const { session, stoppedId } = startSessionNow(ctx, input);
    return { session: sessionOut(session), stoppedSessionId: stoppedId };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    switch_task: typeof command;
  }
}
