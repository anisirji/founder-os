import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { activeSession, pauseSessionAt } from '../../sessions/ops';
import { sessionOut, sessionSchema } from './schemas';

const command = defineCommand({
  name: 'pause_session',
  description: 'Pause the running timer (its time so far is recorded).',
  input: z.object({}),
  output: z.object({ session: sessionSchema }),
  mutates: true,
  exposeToAi: true,
  run(ctx) {
    const s = activeSession(ctx.db);
    if (!s || s.state !== 'running') throw new CommandError('conflict', 'No running timer to pause');
    return { session: sessionOut(pauseSessionAt(ctx, s)) };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    pause_session: typeof command;
  }
}
