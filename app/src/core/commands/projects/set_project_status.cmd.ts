import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { projects, PROJECT_STATUSES } from '../../db/schema';
import { activeProjectCount, focusWarning, MAX_ACTIVE_PROJECTS } from '../../goals/focus';
import { projectSchema } from './schemas';

const command = defineCommand({
  name: 'set_project_status',
  description: `Set a project's focus status: active (a current mission), queued or frozen. More than ${MAX_ACTIVE_PROJECTS} active projects returns a warning but is allowed.`,
  input: z.object({ id: z.string(), status: z.enum(PROJECT_STATUSES) }),
  output: z.object({
    project: projectSchema,
    activeCount: z.number().int(),
    warning: z.string().nullable(),
  }),
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const current = ctx.getOrThrow(projects, input.id);
    const project = ctx.update(projects, current.id, { status: input.status });
    const activeCount = activeProjectCount(ctx.db);
    return { project, activeCount, warning: input.status === 'active' ? focusWarning(activeCount) : null };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    set_project_status: typeof command;
  }
}
