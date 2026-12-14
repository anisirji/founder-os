import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { leads } from '../../db/schema';
import { feedMetric, leadsProjectId, resolveFollowUpAt, syncFollowUp } from '../../trackers/feed';
import {
  CLOSED_LEAD_STATUSES,
  followUpInput,
  leadFollowUpTitle,
  leadKind,
  leadSchema,
  leadStatus,
} from './schemas';

const command = defineCommand({
  name: 'update_lead',
  description:
    'Change a lead (status, follow-up date, contact, need…). Becoming enrolled logs +1 enrolment once; follow-up changes move the follow-up task, and enrolled/lost drops it.',
  input: z.object({
    id: z.string(),
    name: z.string().trim().min(1, 'Name is required').max(160).optional(),
    kind: leadKind.optional(),
    contact: z.string().trim().max(300).nullish(),
    need: z.string().trim().max(1000).nullish(),
    workshopInterest: z.boolean().optional(),
    followUpAt: followUpInput.nullish(),
    status: leadStatus.optional(),
    notes: z.string().trim().max(4000).nullish(),
  }),
  output: leadSchema.extend({ progressLogged: z.number().int() }),
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const before = ctx.getOrThrow(leads, input.id);
    const patch: Partial<typeof leads.$inferInsert> = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.kind !== undefined) patch.kind = input.kind;
    if (input.contact !== undefined) patch.contact = input.contact || null;
    if (input.need !== undefined) patch.need = input.need || null;
    if (input.workshopInterest !== undefined) patch.workshopInterest = input.workshopInterest;
    if (input.followUpAt !== undefined) patch.followUpAt = resolveFollowUpAt(ctx, input.followUpAt);
    if (input.status !== undefined) patch.status = input.status;
    if (input.notes !== undefined) patch.notes = input.notes || null;
    let row = ctx.update(leads, before.id, patch);
    const logged =
      row.status === 'enrolled' && before.status !== 'enrolled'
        ? feedMetric(ctx, 'enrolments', row.id, `Lead tracker: enrolled, ${row.name}`)
        : 0;
    const taskId = syncFollowUp(ctx, {
      currentTaskId: row.followUpTaskId,
      followUpAt: row.followUpAt,
      closed: CLOSED_LEAD_STATUSES.has(row.status),
      title: leadFollowUpTitle(row.name),
      projectId: leadsProjectId(ctx),
    });
    if (taskId !== row.followUpTaskId) row = ctx.update(leads, row.id, { followUpTaskId: taskId });
    return { ...row, progressLogged: logged };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    update_lead: typeof command;
  }
}
