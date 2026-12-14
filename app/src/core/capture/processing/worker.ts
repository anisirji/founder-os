import * as fsp from 'node:fs/promises';
import { FatalError } from '../errors.js';
import { TEXT_EXTENSIONS } from '../attachments/fileTypes.js';
import type { AttachmentStore } from '../attachments/store.js';
import {
  silentLogger,
  type InboxKind,
  type InboxStatus,
  type Logger,
  type ProcessInboxJobPayload,
} from '../types.js';
import { backoffMs, classifyError, errorMessage, type BackoffOptions } from './classify.js';

/** What the worker needs to know about an inbox row. */
export interface InboxItemView {
  id: string;
  kind: InboxKind;
  status: InboxStatus;
  rawText?: string | null;
  /** Relative attachment path as stored by AttachmentStore. */
  attachmentPath?: string | null;
  /** HEIC preview relative path, when known. */
  previewPath?: string | null;
  mime?: string | null;
  /** Transcript (audio) or extracted text (image / text file) from an earlier attempt. */
  transcript?: string | null;
}

export type TranscriptSource = 'transcription' | 'vision' | 'file_text';

/**
 * Persistence port for inbox rows. The app implements it with commands
 * (see README: inbox_set_status / inbox_set_transcript) so change_log and
 * db:changed still fire.
 */
export interface InboxPort {
  get(id: string): Promise<InboxItemView | null>;
  setStatus(id: string, status: InboxStatus, opts?: { error?: string | null }): Promise<void>;
  saveTranscript(id: string, text: string, source: TranscriptSource): Promise<void>;
}

export interface AiInput {
  itemId: string;
  absPath: string;
  mime: string;
}

export interface ProcessorDeps {
  inbox: InboxPort;
  store: AttachmentStore;
  /** Always OpenAI (DECISIONS #3). Throw NeedsKeyError when no OpenAI key. */
  transcribe: (input: AiInput) => Promise<{ text: string }>;
  /** Uses the configured ai.provider. */
  describeImage: (input: AiInput) => Promise<{ text: string }>;
  /** Structured-output extraction → `extractions` rows (proposed). */
  extract: (input: { itemId: string; kind: InboxKind; text: string }) => Promise<unknown>;
  /** When false, jobs wait without consuming an attempt. Default: always online. */
  isOnline?: () => boolean;
  logger?: Logger;
  maxAttempts?: number;
  backoff?: BackoffOptions;
  /** Max bytes read from a text-like generic file. Default 256 KiB. */
  maxTextFileBytes?: number;
}

export interface ProcessJob {
  payload: ProcessInboxJobPayload;
  /** 1-based attempt number (from the jobs table). */
  attempt: number;
}

export type ProcessOutcome =
  | { status: 'done'; itemStatus: 'ready'; extracted: boolean }
  | { status: 'skipped'; reason: string }
  | { status: 'needs_key'; message: string }
  | { status: 'deferred'; message: string }
  | { status: 'retry'; delayMs: number; error: string; countsAttempt: boolean }
  | { status: 'failed'; error: string };

export const OFFLINE_RETRY_MS = 60_000;

/**
 * Returns the handler for `inbox.process` jobs. The job queue persists the
 * outcome: `retry` → reschedule after delayMs; anything else → job complete.
 * The original attachment is never modified or deleted here.
 */
export function createInboxProcessor(deps: ProcessorDeps): (job: ProcessJob) => Promise<ProcessOutcome> {
  const logger = deps.logger ?? silentLogger;
  const maxAttempts = deps.maxAttempts ?? 5;
  const maxTextBytes = deps.maxTextFileBytes ?? 256 * 1024;

  return async function processInboxItem(job) {
    const { inboxItemId: id, auto } = job.payload;
    const item = await deps.inbox.get(id);
    if (!item) return { status: 'skipped', reason: 'item not found' };
    if (item.status === 'done') return { status: 'skipped', reason: 'item already done' };
    if (auto && (item.status === 'ready' || item.status === 'failed' || item.status === 'needs_key')) {
      return { status: 'skipped', reason: `auto job ignored for status ${item.status}` };
    }
    if (deps.isOnline && !deps.isOnline()) {
      return {
        status: 'retry',
        delayMs: OFFLINE_RETRY_MS,
        error: 'Waiting for an internet connection.',
        countsAttempt: false,
      };
    }

    await deps.inbox.setStatus(id, 'processing', { error: null });
    try {
      const text = await textFor(item);
      let extracted = false;
      if (text && text.trim()) {
        await deps.extract({ itemId: id, kind: item.kind, text });
        extracted = true;
      }
      await deps.inbox.setStatus(id, 'ready', {
        error: extracted ? null : 'No text found to extract from. The original is kept.',
      });
      return { status: 'done', itemStatus: 'ready', extracted };
    } catch (err) {
      const cls = classifyError(err);
      const msg = errorMessage(err);
      logger.warn('inbox processing error', { itemId: id, attempt: job.attempt, class: cls, error: msg });
      switch (cls) {
        case 'needs_key':
          await deps.inbox.setStatus(id, 'needs_key', { error: msg });
          return { status: 'needs_key', message: msg };
        case 'cap':
          await deps.inbox.setStatus(id, 'new', { error: msg });
          return { status: 'deferred', message: msg };
        case 'retryable':
          if (job.attempt < maxAttempts) {
            const hinted = (err as { retryAfterMs?: unknown })?.retryAfterMs;
            const delayMs =
              typeof hinted === 'number' && hinted > 0 ? hinted : backoffMs(job.attempt, deps.backoff);
            await deps.inbox.setStatus(id, 'processing', { error: `Will retry: ${msg}` });
            return { status: 'retry', delayMs, error: msg, countsAttempt: true };
          }
          await deps.inbox.setStatus(id, 'failed', {
            error: `${msg} (gave up after ${job.attempt} attempts)`,
          });
          return { status: 'failed', error: msg };
        case 'fatal':
          await deps.inbox.setStatus(id, 'failed', { error: msg });
          return { status: 'failed', error: msg };
      }
    }
  };

  async function textFor(item: InboxItemView): Promise<string> {
    switch (item.kind) {
      case 'text':
        return item.rawText ?? '';
      case 'audio': {
        if (item.transcript) return joinNote(item.rawText, item.transcript);
        const rel = requirePath(item);
        const { text } = await deps.transcribe({
          itemId: item.id,
          absPath: deps.store.resolve(rel),
          mime: item.mime ?? mimeFromPath(rel),
        });
        await deps.inbox.saveTranscript(item.id, text, 'transcription');
        return joinNote(item.rawText, text);
      }
      case 'image': {
        if (item.transcript) return joinNote(item.rawText, item.transcript);
        const rel = requirePath(item);
        let visionRel = rel;
        if (rel.endsWith('.heic')) {
          const preview = item.previewPath || (await deps.store.ensurePreview(rel));
          if (!preview)
            throw new FatalError('Could not convert this HEIC image for analysis. The original is kept.');
          visionRel = preview;
        }
        const { text } = await deps.describeImage({
          itemId: item.id,
          absPath: deps.store.resolve(visionRel),
          mime: mimeFromPath(visionRel),
        });
        await deps.inbox.saveTranscript(item.id, text, 'vision');
        return joinNote(item.rawText, text);
      }
      case 'file': {
        if (item.transcript) return joinNote(item.rawText, item.transcript);
        const rel = requirePath(item);
        const ext = rel.split('.').pop() ?? '';
        if (!TEXT_EXTENSIONS.has(ext)) return item.rawText ?? '';
        const text = await readTextPrefix(deps.store.resolve(rel), maxTextBytes);
        await deps.inbox.saveTranscript(item.id, text, 'file_text');
        return joinNote(item.rawText, text);
      }
    }
  }
}

function requirePath(item: InboxItemView): string {
  if (!item.attachmentPath) throw new FatalError('This item has no attachment.');
  return item.attachmentPath;
}

function joinNote(note: string | null | undefined, body: string): string {
  return note && note.trim() ? `${note.trim()}\n\n${body}` : body;
}

const MIME_BY_EXT: Record<string, string> = {
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  webm: 'audio/webm',
  png: 'image/png',
  jpg: 'image/jpeg',
  heic: 'image/heic',
};

function mimeFromPath(rel: string): string {
  return MIME_BY_EXT[rel.split('.').pop() ?? ''] ?? 'application/octet-stream';
}

async function readTextPrefix(abs: string, max: number): Promise<string> {
  const fh = await fsp.open(abs, 'r');
  try {
    const buf = Buffer.alloc(max);
    const { bytesRead } = await fh.read(buf, 0, max, 0);
    return new TextDecoder('utf-8', { fatal: false }).decode(buf.subarray(0, bytesRead)).replace(/�+$/, '');
  } finally {
    await fh.close();
  }
}
