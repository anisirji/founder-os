import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { activeSession, describeSession, elapsedSeconds } from '../../sessions/ops';
import { sessionSchema } from './schemas';
import { sessionOut } from './schemas';

const command = defineCommand({
  name: 'get_current_session',
  description: 'The running or paused timer with its task, project and elapsed time (null when idle).',
  input: z.object({}),
  output: z.object({
    now: z.string(),
    session: sessionSchema
      .extend({
        title: z.string(),
        projectName: z.string().nullable(),
        estimateMin: z.number().nullable(),
        doneWhen: z.string().nullable(),
        goalTitle: z.string().nullable(),
        elapsedSec: z.number().int(),
      })
      .nullable(),
  }),
  mutates: false,
  exposeToAi: true,
  run(ctx) {
    const s = activeSession(ctx.db);
    if (!s) return { now: ctx.nowIso, session: null };
    const info = describeSession(ctx.db, s);
    return {
      now: ctx.nowIso,
      session: {
        ...sessionOut(s),
        projectId: info.projectId,
        title: info.title,
        projectName: info.projectName,
        estimateMin: info.estimateMin,
        doneWhen: info.doneWhen,
        goalTitle: info.goalTitle,
        elapsedSec: elapsedSeconds(s, ctx.now),
      },
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_current_session: typeof command;
  }
}
