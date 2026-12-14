import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { acceptExtraction, extractionEdits } from '../../inbox/accept';

/**
 * Accept a proposed card (optionally edited first). Creates the record by running create_task /
 * create_goal / create_block / log_goal_progress / complete_task by name in the same undo batch.
 */
const command = defineCommand({
  name: 'accept_extraction',
  description: 'Accept a proposed inbox extraction, creating the task, goal, block or progress entry.',
  input: z.object({ id: z.string(), edits: extractionEdits.optional() }),
  output: z.object({
    id: z.string(),
    status: z.literal('accepted'),
    command: z.string(),
    createdEntityId: z.string().nullable(),
  }),
  mutates: true,
  exposeToAi: true,
  run(ctx, input) {
    const r = acceptExtraction(ctx, input.id, input.edits);
    return { id: input.id, status: 'accepted' as const, ...r };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    accept_extraction: typeof command;
  }
}
