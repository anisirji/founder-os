import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { startSessionNow } from '../../sessions/ops';
import { sessionOut, sessionSchema, startInput } from './schemas';

const command = defineCommand({
  name: 'start_session',
  description:
    'Start the timer on a task, a project or a labelled block. Any running or paused session is stopped first (only one runs at a time).',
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
    start_session: typeof command;
  }
}
