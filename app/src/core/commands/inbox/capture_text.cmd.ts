import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { attachmentExists } from '../../inbox/attachments';
import { createInboxItem, dbSource, requireText } from '../../inbox/capture';
import { CommandError } from '../../bus/types';
import { captureOutput, captureSource, storedAttachment } from './schemas';

const command = defineCommand({
  name: 'capture_text',
  description: 'Add a text note to the Inbox; it is processed into proposed tasks, goals and events.',
  input: z.object({
    text: z.string().max(100_000),
    source: captureSource.optional(),
    /** importer: original capture time (accepted, not stored) */
    capturedAt: z.string().optional(),
    /** importer: an attachment already stored under attachments/ */
    attachment: storedAttachment.optional(),
  }),
  output: captureOutput,
  mutates: true,
  exposeToAi: true,
  // SPEC §11 lists capture_text as an MCP tool; the MCP domain flips this when it marks the §11 set.
  exposeToMcp: false,
  run(ctx, input) {
    const text = requireText(input.text);
    const a = input.attachment;
    if (a && !attachmentExists(a.path))
      throw new CommandError('validation_error', 'Attachment file not found', 'attachment.path');
    const mime = a?.mime ?? a?.mediaType ?? null;
    return createInboxItem(ctx, {
      kind: a ? (a.kind ?? 'file') : 'text',
      rawText: text,
      ...(a
        ? {
            attachmentPath: a.path,
            mime,
            sha256: a.sha256,
            sizeBytes: a.size,
            originalName: a.originalName ?? null,
            previewPath: a.previewPath ?? null,
          }
        : {}),
      source: dbSource(input.source, ctx.actor),
      capturedAt: input.capturedAt,
    });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    capture_text: typeof command;
  }
}
