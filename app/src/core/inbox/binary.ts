/**
 * Shared body of capture_audio / capture_image / capture_file: store raw bytes (renderer) or validate an
 * already-stored attachment (capture module / importer), then create the inbox row.
 */
import type { z } from 'zod';
import { CommandError, type Ctx } from '../bus/types';
import type { AttachmentKind } from '../capture/attachments/fileTypes';
import type { binaryCaptureInput } from '../commands/inbox/schemas';
import { attachmentExists, removeAttachment, saveAttachmentBytes, type SavedAttachment } from './attachments';
import { createInboxItem, dbSource, type CaptureOutput } from './capture';

type BinaryInput = z.output<typeof binaryCaptureInput>;

const KIND_FROM_MIME = (mime: string | undefined): AttachmentKind | undefined =>
  mime?.startsWith('audio/') ? 'audio' : mime?.startsWith('image/') ? 'image' : undefined;

export function captureBinary(ctx: Ctx, input: BinaryInput, expect: AttachmentKind[]): CaptureOutput {
  let saved: SavedAttachment & { previewPath?: string };
  let wroteFile = false;
  if (input.data) {
    saved = saveAttachmentBytes(input.data, {
      ...(input.originalName ? { originalName: input.originalName } : {}),
      ...(input.mime ? { mime: input.mime } : {}),
      expect,
      now: ctx.now,
    });
    wroteFile = true;
  } else {
    const a = input.attachment!;
    if (!attachmentExists(a.path))
      throw new CommandError('validation_error', 'Attachment file not found', 'attachment.path');
    const mime = a.mime ?? a.mediaType ?? 'application/octet-stream';
    const kind = a.kind ?? KIND_FROM_MIME(mime) ?? 'file';
    if (!expect.includes(kind))
      throw new CommandError(
        'validation_error',
        `Expected ${expect.join(' or ')}, got ${kind}`,
        'attachment',
      );
    saved = {
      kind,
      path: a.path,
      mime,
      size: a.size,
      sha256: a.sha256,
      originalName: a.originalName ?? a.path.split('/').pop()!,
      ...(a.previewPath ? { previewPath: a.previewPath } : {}),
    };
  }
  try {
    const note = input.text?.trim();
    return createInboxItem(ctx, {
      kind: saved.kind,
      rawText: note || null,
      attachmentPath: saved.path,
      mime: saved.mime,
      sha256: saved.sha256,
      sizeBytes: saved.size,
      originalName: saved.originalName,
      previewPath: saved.previewPath ?? null,
      durationMs: input.durationMs ?? null,
      source: dbSource(input.source, ctx.actor),
    });
  } catch (err) {
    // the row was not created → do not leave an orphaned file behind
    if (wroteFile) removeAttachment(saved.path);
    throw err;
  }
}
