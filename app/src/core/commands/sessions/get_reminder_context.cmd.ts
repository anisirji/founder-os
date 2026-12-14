import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { planBlocks, projects } from '../../db/schema';

const blockView = z.object({
  id: z.string(),
  title: z.string(),
  startAt: z.string(),
  endAt: z.string(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  taskId: z.string().nullable(),
  kind: z.enum(['fixed', 'flexible', 'break', 'meeting']),
  locked: z.boolean(),
  snoozedUntil: z.string().nullable(),
});

/** Block details for the Quick Check-in window's reminder mode (Start now / Snooze 10m / Reschedule). */
const command = defineCommand({
  name: 'get_reminder_context',
  description: 'Details of a reminded plan block (and the block after it) for the reminder window.',
  input: z.object({ blockId: z.string().min(1), nextBlockId: z.string().min(1).optional() }),
  output: z.object({ now: z.string(), block: blockView, next: blockView.nullable() }),
  mutates: false,
  exposeToAi: false,
  run(ctx, input) {
    const view = (id: string) => {
      const b = ctx.getOrThrow(planBlocks, id);
      const p = b.projectId
        ? ctx.db.select().from(projects).where(eq(projects.id, b.projectId)).get()
        : undefined;
      return {
        id: b.id,
        title: b.title,
        startAt: b.startAt,
        endAt: b.endAt,
        projectId: b.projectId,
        projectName: p?.name ?? null,
        taskId: b.taskId,
        kind: b.kind,
        locked: b.kind === 'fixed' || b.protected || b.calendarSource === 'google',
        snoozedUntil: b.snoozedUntil,
      };
    };
    return {
      now: ctx.nowIso,
      block: view(input.blockId),
      next: input.nextBlockId ? view(input.nextBlockId) : null,
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_reminder_context: typeof command;
  }
}
