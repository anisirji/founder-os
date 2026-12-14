import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { dayTemplates } from '../../db/schema';
import { activeTemplate, weekdayInput } from '../../plan/templates';

/** Remove a weekday's template (soft delete): that day is no longer filled. */
const command = defineCommand({
  name: 'delete_day_template',
  description: 'Remove the day template of a weekday (that day will not be filled from a template).',
  input: z.object({ weekday: weekdayInput }),
  output: z.object({ id: z.string(), weekday: z.number().int() }),
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const tpl = activeTemplate(ctx.db, input.weekday);
    if (!tpl) throw new CommandError('not_found', 'That weekday has no template');
    ctx.softDelete(dayTemplates, tpl.id);
    return { id: tpl.id, weekday: input.weekday };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    delete_day_template: typeof command;
  }
}
