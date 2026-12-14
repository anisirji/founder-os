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
  name: 'create_lead',
  description:
    'Add a lead (name, type college/school/professional, contact, need, workshop interest, follow-up date, status). Status enrolled logs +1 enrolment; a follow-up date creates a follow-up task.',
  input: z.object({
    name: z.string().trim().min(1, 'Name is required').max(160),
    kind: leadKind,
    contact: z.string().trim().max(300).nullish(),
    need: z.string().trim().max(1000).nullish(),
    workshopInterest: z.boolean().default(false),
    followUpAt: followUpInput.nullish(),
    status: leadStatus.default('new'),
    notes: z.string().trim().max(4000).nullish(),
  }),
  output: leadSchema.extend({ progressLogged: z.number().int() }),
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const followUpAt = resolveFollowUpAt(ctx, input.followUpAt);
    let row = ctx.insert(leads, {
      name: input.name,
      kind: input.kind,
      contact: input.contact || null,
      need: input.need || null,
      workshopInterest: input.workshopInterest,
      followUpAt,
      status: input.status,
      notes: input.notes || null,
    });
    const logged =
      row.status === 'enrolled'
        ? feedMetric(ctx, 'enrolments', row.id, `Lead tracker: enrolled, ${row.name}`)
        : 0;
    const taskId = syncFollowUp(ctx, {
      currentTaskId: null,
      followUpAt,
      closed: CLOSED_LEAD_STATUSES.has(row.status),
      title: leadFollowUpTitle(row.name),
      projectId: leadsProjectId(ctx),
    });
    if (taskId) row = ctx.update(leads, row.id, { followUpTaskId: taskId });
    return { ...row, progressLogged: logged };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    create_lead: typeof command;
  }
}
