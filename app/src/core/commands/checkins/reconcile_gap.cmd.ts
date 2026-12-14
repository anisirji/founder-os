import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { isoInstant } from '../../activity/rows';
import { runReconcile } from '../../checkins/ops';

/**
 * Sleep / crash / app-closed recovery (SPEC §5.3), run by the scheduler on launch and on resume:
 * stops a running timer at the last alive moment, marks the gap's working time `unknown` and creates ONE
 * catch-up check-in for it.
 */
const command = defineCommand({
  name: 'reconcile_gap',
  description:
    'Internal: reconcile a gap after sleep or a crash (stop timer, mark unknown time, one catch-up).',
  input: z.object({
    resumedAt: isoInstant().optional(),
    suspendedAt: isoInstant().optional(),
    lastHeartbeatAt: isoInstant().optional(),
    minGapMinutes: z.number().min(0).default(5),
  }),
  output: z.object({
    gapMinutes: z.number(),
    stoppedSessionId: z.string().nullable(),
    catchUpCheckinId: z.string().nullable(),
    missedIds: z.array(z.string()),
    unknownMinutes: z.number(),
    warnings: z.array(z.string()),
  }),
  mutates: true,
  exposeToAi: false,
  run(ctx, input) {
    return runReconcile(ctx, {
      resumedAt: input.resumedAt ?? ctx.nowIso,
      suspendedAt: input.suspendedAt ?? null,
      lastHeartbeatAt: input.lastHeartbeatAt ?? null,
      minGapMinutes: input.minGapMinutes,
    });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    reconcile_gap: typeof command;
  }
}
