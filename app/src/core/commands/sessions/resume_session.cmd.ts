import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { activeSession, resumeSessionAt } from '../../sessions/ops';
import { sessionOut, sessionSchema } from './schemas';

const command = defineCommand({
  name: 'resume_session',
  description: 'Resume the paused timer.',
  input: z.object({}),
  output: z.object({ session: sessionSchema }),
  mutates: true,
  exposeToAi: true,
  run(ctx) {
    const s = activeSession(ctx.db);
    if (!s || s.state !== 'paused') throw new CommandError('conflict', 'No paused timer to resume');
    return { session: sessionOut(resumeSessionAt(ctx, s)) };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    resume_session: typeof command;
  }
}
