import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { leads } from '../../db/schema';
import { syncFollowUp, unfeedRow } from '../../trackers/feed';
import { leadSchema } from './schemas';

const command = defineCommand({
  name: 'delete_lead',
  description: 'Delete a lead; the enrolment progress it logged and its open follow-up task are removed too.',
  input: z.object({ id: z.string() }),
  output: leadSchema,
  mutates: true,
  exposeToAi: true,
  confirm: 'ai_only',
  run(ctx, input) {
    const row = ctx.getOrThrow(leads, input.id);
    unfeedRow(ctx, row.id);
    syncFollowUp(ctx, {
      currentTaskId: row.followUpTaskId,
      followUpAt: null,
      closed: true,
      title: '',
      projectId: null,
    });
    return ctx.softDelete(leads, row.id);
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    delete_lead: typeof command;
  }
}
