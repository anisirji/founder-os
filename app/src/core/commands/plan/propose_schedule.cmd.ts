import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { propose } from '../../plan/propose';
import {
  blockChangeSchema,
  blockSchema,
  careerShareSchema,
  localDate,
  planErrorSchema,
  scheduleChangesInput,
} from './schemas';

const draftSchema = z.object({
  title: z.string(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  taskId: z.string().nullable(),
  startAt: z.string(),
  endAt: z.string(),
  kind: z.enum(['fixed', 'flexible', 'break', 'meeting']),
  protected: z.boolean(),
  localDate: z.string(),
  localStart: z.string(),
  localEnd: z.string(),
});

export const proposalSchema = z.object({
  proposalId: z.string(),
  source: z.enum(['given', 'template']),
  ok: z.boolean(),
  errors: z.array(planErrorSchema),
  changeCount: z.number().int(),
  needsPreview: z.boolean(),
  created: z.array(draftSchema.extend({ ref: z.string(), templateId: z.string().nullable() })),
  moved: z.array(
    z.object({ id: z.string(), before: blockSchema, after: draftSchema, timeChanged: z.boolean() }),
  ),
  deleted: z.array(blockSchema),
  unchanged: z.array(z.string()),
  apply: z.object({
    upserts: z.array(blockChangeSchema),
    deletes: z.array(z.string()),
    reason: z.string().optional(),
  }),
  careerShare: careerShareSchema,
  template: z
    .object({
      days: z.array(
        z.object({
          date: z.string(),
          weekday: z.number().int(),
          templateId: z.string().nullable(),
          templateName: z.string().nullable(),
          focusProjectId: z.string().nullable(),
          focusLabel: z.string().nullable(),
        }),
      ),
      skipped: z.array(
        z.object({
          date: z.string(),
          title: z.string(),
          reason: z.enum(['already_planned', 'past', 'too_short']),
        }),
      ),
    })
    .nullable(),
  summary: z.string(),
});
export type ProposalOut = z.infer<typeof proposalSchema>;

/**
 * Read-only. With `upserts` / `deletes`: validate those changes (locks, overlaps) and return the diff.
 * With neither: propose filling `date` (or its week with scope 'week') from the day templates.
 * The result is also broadcast as `plan:proposal` so the Timeline can show it as ghost blocks.
 */
const command = defineCommand({
  name: 'propose_schedule',
  description:
    'Preview a schedule change without writing anything: returns the diff (new, moved, removed blocks), problems (locked/overlap) and the planned career share. With no changes, proposes filling the day from its template.',
  input: z.object({
    date: localDate.optional().describe('Local date YYYY-MM-DD (default today)'),
    scope: z.enum(['day', 'week']).default('day').describe('Template fill scope when no changes are given'),
    ...scheduleChangesInput,
    confirmLocked: z.boolean().optional(),
  }),
  output: proposalSchema,
  mutates: false,
  exposeToAi: true,
  exposeToMcp: true,
  run(ctx, input) {
    const out = propose(ctx.db, input, ctx.actor, ctx.now);
    if (out.changeCount > 0 || out.errors.length)
      ctx.emit('plan:proposal', { proposal: out, actor: ctx.actor });
    return out;
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    propose_schedule: typeof command;
  }
}

declare module '@shared/events' {
  interface AniEvents {
    /** A schedule proposal to preview as ghost blocks (from propose_schedule, any caller). */
    'plan:proposal': { proposal: ProposalOut; actor: string };
  }
}
