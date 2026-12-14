import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { blocksOverlapping } from '../../activity/rows';
import { getPlatform } from '../../platform';
import { activeSession, stopSessionAt } from '../../sessions/ops';

const blockRef = z.object({ id: z.string(), title: z.string(), startAt: z.string(), endAt: z.string() });

/**
 * Tray "Skip" (DECISIONS §18): stop the current timer without completing the task and move on. The plan
 * itself is not changed (plan ≠ activity); the next planned block is offered in a notification.
 */
const command = defineCommand({
  name: 'skip_current_block',
  description:
    'Skip what is running now: stop the timer without completing the task and point to the next block.',
  input: z.object({}),
  output: z.object({
    stoppedSessionId: z.string().nullable(),
    skippedBlock: blockRef.nullable(),
    nextBlock: blockRef.nullable(),
  }),
  mutates: true,
  exposeToAi: true,
  run(ctx) {
    const nowMs = ctx.now.getTime();
    const dayAhead = new Date(nowMs + 18 * 3600_000).toISOString();
    const blocks = blocksOverlapping(ctx.db, ctx.nowIso, dayAhead)
      .filter((b) => b.kind !== 'break')
      .sort((a, b) => a.startAt.localeCompare(b.startAt));
    const current = blocks.find((b) => Date.parse(b.startAt) <= nowMs && nowMs < Date.parse(b.endAt)) ?? null;
    const next = blocks.find((b) => Date.parse(b.startAt) > nowMs && b.id !== current?.id) ?? null;
    const s = activeSession(ctx.db);
    if (!s && !current) throw new CommandError('conflict', 'Nothing to skip right now');
    if (s) stopSessionAt(ctx, s);
    const ref = (b: typeof current) =>
      b ? { id: b.id, title: b.title, startAt: b.startAt, endAt: b.endAt } : null;
    ctx.afterCommit(() =>
      getPlatform().notify({
        title: current ? `Skipped ${current.title}` : 'Timer stopped',
        body: next ? `Next: ${next.title}` : 'Nothing else planned for now.',
        silent: true,
      }),
    );
    return { stoppedSessionId: s?.id ?? null, skippedBlock: ref(current), nextBlock: ref(next) };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    skip_current_block: typeof command;
  }
}
