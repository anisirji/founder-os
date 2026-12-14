import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { upsertFtsDoc } from '../../db/fts';
import { inboxItems } from '../../db/schema';
import { requireSystem } from './internal';

/** Internal (inbox.process worker → InboxPort.saveTranscript): transcript / vision text / file text. */
const command = defineCommand({
  name: 'inbox_set_transcript',
  description: 'Internal: store the transcript or extracted text of an inbox item.',
  input: z.object({
    id: z.string(),
    text: z.string().max(1_000_000),
    source: z.enum(['transcription', 'vision', 'file_text']),
  }),
  output: z.object({ id: z.string() }),
  mutates: true,
  exposeToAi: false,
  exposeToMcp: false,
  run(ctx, input) {
    requireSystem(ctx);
    const row = ctx.update(inboxItems, input.id, { transcript: input.text });
    // transcripts are searchable (search_history, SPEC §6.3)
    upsertFtsDoc(ctx.db, 'transcript', row.id, input.text);
    return { id: row.id };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    inbox_set_transcript: typeof command;
  }
}
