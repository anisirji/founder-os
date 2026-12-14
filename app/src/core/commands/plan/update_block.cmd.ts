import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { planBlocks, BLOCK_KINDS } from '../../db/schema';
import { blockOut, getBlockRow, projectInfo, timezoneOf } from '../../plan/blocks';
import { applySchedule } from '../../plan/schedule';
import { blockSchema } from './schemas';

/**
 * Edit a block's title, project, task, kind or protected flag. Like move_block this writes a new version
 * (the original stays). `publishToGoogle` is a sync flag and is updated in place.
 */
const command = defineCommand({
  name: 'update_block',
  description:
    'Edit a plan block (title, project, task, kind, protected). Keeps the original as history; locked blocks cannot be edited by the AI.',
  input: z.object({
    id: z.string(),
    title: z.string().trim().min(1).max(200).optional(),
    projectId: z.string().nullable().optional(),
    taskId: z.string().nullable().optional(),
    kind: z.enum(BLOCK_KINDS).optional(),
    protected: z.boolean().optional(),
    publishToGoogle: z.boolean().optional(),
    reason: z.string().trim().max(300).optional(),
    confirmLocked: z.boolean().optional(),
  }),
  output: blockSchema.extend({ previousId: z.string() }),
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const { id, publishToGoogle, reason, confirmLocked, ...fields } = input;
    const res = applySchedule(
      ctx,
      { upserts: [{ id, ...fields }], deletes: [] },
      { reason: reason ?? 'Block edited', confirmLocked },
    );
    let currentId = res.moved[0]?.toId ?? id;
    if (publishToGoogle !== undefined) {
      currentId = ctx.update(planBlocks, ctx.getOrThrow(planBlocks, currentId).id, { publishToGoogle }).id;
    }
    const row = getBlockRow(ctx.db, currentId)!;
    return { ...blockOut(row, timezoneOf(ctx.db), projectInfo(ctx.db)), previousId: id };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    update_block: typeof command;
  }
}
