import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { activeSession, stopSessionAt } from '../../sessions/ops';
import { sessionOut, sessionSchema } from './schemas';

const command = defineCommand({
  name: 'stop_session',
  description: 'Stop (finish) the running or paused timer and record its time.',
  input: z.object({}),
  output: z.object({ session: sessionSchema }),
  mutates: true,
  exposeToAi: true,
  run(ctx) {
    const s = activeSession(ctx.db);
    if (!s) throw new CommandError('conflict', 'No timer is running');
    return { session: sessionOut(stopSessionAt(ctx, s)) };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    stop_session: typeof command;
  }
}
