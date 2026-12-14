import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { dayTemplates, type DayTemplateBlock } from '../../db/schema';
import {
  activeTemplate,
  checkTemplateBlocks,
  sortTemplateBlocks,
  templateBlockInput,
  weekdayInput,
} from '../../plan/templates';
import { dayTemplateSchema } from './schemas';

/** Create or replace the active day template of one or more weekdays (DECISIONS §19). */
const command = defineCommand({
  name: 'set_day_template',
  description:
    'Set the day template (list of HH:MM blocks) for one or more weekdays. A block with focusProjectSlot takes the weekday focus project from the project map.',
  input: z.object({
    weekdays: z.array(weekdayInput).min(1).max(7),
    name: z.string().trim().min(1).max(80).default('Workday'),
    blocks: z.array(templateBlockInput).max(48),
  }),
  output: z.array(dayTemplateSchema),
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const blocks: DayTemplateBlock[] = sortTemplateBlocks(
      input.blocks.map((b) => ({
        start: b.start,
        end: b.end,
        title: b.title,
        projectId: b.projectId ?? null,
        kind: b.kind,
        focusProjectSlot: b.focusProjectSlot,
      })),
    );
    const problem = checkTemplateBlocks(blocks);
    if (problem) throw new CommandError('validation_error', problem, 'blocks');
    const out = [];
    for (const weekday of [...new Set(input.weekdays)]) {
      const existing = activeTemplate(ctx.db, weekday);
      out.push(
        existing
          ? ctx.update(dayTemplates, existing.id, { name: input.name, blocks })
          : ctx.insert(dayTemplates, { weekday, name: input.name, blocks, active: true }),
      );
    }
    return out;
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    set_day_template: typeof command;
  }
}
