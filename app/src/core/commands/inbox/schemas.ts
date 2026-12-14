import { z } from 'zod';
import { bytes } from '../../bus/zod';
import { CAPTURE_INPUT_SOURCES } from '../../inbox/capture';
import {
  EXTRACTION_STATUSES,
  EXTRACTION_TYPES,
  INBOX_KINDS,
  INBOX_STATUSES,
  CAPTURE_SOURCES,
} from '../../db/schema';

export const captureSource = z.enum(CAPTURE_INPUT_SOURCES);

/**
 * An attachment that is already stored under `<userData>/attachments` (capture module `AttachmentStore`,
 * importer). Accepts the capture module's camelized shape (`mime`, `previewPath`) and the importer's
 * (`mediaType`, `kind`).
 */
export const storedAttachment = z.object({
  path: z.string().min(1).max(200),
  mime: z.string().max(100).optional(),
  mediaType: z.string().max(100).optional(),
  size: z.number().int().min(0),
  sha256: z.string().regex(/^[0-9a-f]{64}$/, 'Expected a sha256 hex digest'),
  originalName: z.string().max(300).optional(),
  previewPath: z.string().max(200).optional(),
  kind: z.enum(['audio', 'image', 'file']).optional(),
});

/** Binary capture input: either raw bytes (renderer) or an already-stored attachment (main side). */
export const binaryCaptureInput = z
  .object({
    data: bytes().optional(),
    attachment: storedAttachment.optional(),
    originalName: z.string().max(300).optional(),
    mime: z.string().max(100).optional(),
    text: z.string().max(100_000).optional(),
    durationMs: z
      .number()
      .int()
      .min(0)
      .max(24 * 3_600_000)
      .optional(),
    source: captureSource.optional(),
  })
  .refine((v) => (v.data ? 1 : 0) + (v.attachment ? 1 : 0) === 1, {
    message: 'Provide exactly one of data or attachment',
    path: ['data'],
  });

export const captureOutput = z.object({
  id: z.string(),
  kind: z.enum(INBOX_KINDS),
  status: z.literal('new'),
  autoQueued: z.boolean(),
});

export const inboxItemSchema = z.object({
  id: z.string(),
  kind: z.enum(INBOX_KINDS),
  rawText: z.string().nullable(),
  attachmentPath: z.string().nullable(),
  mime: z.string().nullable(),
  sizeBytes: z.number().nullable(),
  originalName: z.string().nullable(),
  previewPath: z.string().nullable(),
  durationMs: z.number().nullable(),
  source: z.enum(CAPTURE_SOURCES),
  transcript: z.string().nullable(),
  status: z.enum(INBOX_STATUSES),
  error: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const extractionSchema = z.object({
  id: z.string(),
  inboxItemId: z.string(),
  type: z.enum(EXTRACTION_TYPES),
  payload: z.record(z.string(), z.unknown()),
  status: z.enum(EXTRACTION_STATUSES),
  createdEntityId: z.string().nullable(),
  fingerprint: z.string(),
  createdAt: z.string(),
});

export type InboxItemRow = z.infer<typeof inboxItemSchema>;
export type ExtractionRow = z.infer<typeof extractionSchema>;

/** Pick the schema fields from a DB row (drops deletedAt/sha256 and anything else). */
export function toInboxItem(r: InboxItemRow & Record<string, unknown>): InboxItemRow {
  return {
    id: r.id,
    kind: r.kind,
    rawText: r.rawText,
    attachmentPath: r.attachmentPath,
    mime: r.mime,
    sizeBytes: r.sizeBytes,
    originalName: r.originalName,
    previewPath: r.previewPath,
    durationMs: r.durationMs,
    source: r.source,
    transcript: r.transcript,
    status: r.status,
    error: r.error,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

export function toExtraction(r: ExtractionRow & Record<string, unknown>): ExtractionRow {
  return {
    id: r.id,
    inboxItemId: r.inboxItemId,
    type: r.type,
    payload: r.payload,
    status: r.status,
    createdEntityId: r.createdEntityId,
    fingerprint: r.fingerprint,
    createdAt: r.createdAt,
  };
}
