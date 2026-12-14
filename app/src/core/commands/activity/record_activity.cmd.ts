import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { ACTIVITY_SOURCES, checkins, projects, sessions, tasks } from '../../db/schema';
import { recordInterval } from '../../activity/record';
import { isoInstant } from '../../activity/rows';
import { checkpointRunningSession } from '../../sessions/ops';
import { trimOut, trimSchema } from './schemas';

/**
 * Records a piece of activity (SPEC §0 rule 3: every interval carries a source). timer/confirmed evidence
 * cannot overlap: the newer interval trims, splits or removes older rows, and those trims are logged in
 * change_log within the same batch. unknown only fills gaps; suggested is an overlay.
 */
const command = defineCommand({
  name: 'record_activity',
  description:
    'Record what was done in a time range (source confirmed by default). Overlapping older timer/confirmed time is trimmed.',
  input: z
    .object({
      startAt: isoInstant(),
      endAt: isoInstant(),
      projectId: z.string().min(1).optional(),
      taskId: z.string().min(1).optional(),
      label: z.string().max(300).optional(),
      source: z.enum(ACTIVITY_SOURCES).default('confirmed'),
      isWork: z.boolean().default(true),
      checkinId: z.string().min(1).optional(),
      sessionId: z.string().min(1).optional(),
    })
    .refine((v) => Date.parse(v.endAt) > Date.parse(v.startAt), {
      message: 'endAt must be after startAt',
      path: ['endAt'],
    }),
  output: z.object({ ids: z.array(z.string()), trims: z.array(trimSchema) }),
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    let projectId = input.projectId ?? null;
    if (input.taskId) projectId = projectId ?? ctx.getOrThrow(tasks, input.taskId).projectId;
    if (projectId) ctx.getOrThrow(projects, projectId);
    if (input.checkinId) ctx.getOrThrow(checkins, input.checkinId);
    if (input.sessionId) ctx.getOrThrow(sessions, input.sessionId);
    if (input.source === 'confirmed' || input.source === 'timer') checkpointRunningSession(ctx);
    const res = recordInterval(ctx, {
      start_at: input.startAt,
      end_at: input.endAt,
      project_id: projectId,
      task_id: input.taskId ?? null,
      label: input.label ?? null,
      source: input.source,
      is_work: input.isWork,
      checkin_id: input.checkinId ?? null,
      session_id: input.sessionId ?? null,
    });
    return { ids: res.ids, trims: res.trims.map(trimOut) };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    record_activity: typeof command;
  }
}
