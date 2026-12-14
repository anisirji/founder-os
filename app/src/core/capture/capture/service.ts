import { CaptureError } from '../errors.js';
import type { AttachmentKind } from '../attachments/fileTypes.js';
import type { AttachmentStore, SaveAttachmentInput, StoredAttachment } from '../attachments/store.js';
import {
  JOB_TYPE_PROCESS_INBOX,
  silentLogger,
  type Actor,
  type EnqueueJob,
  type InboxKind,
  type Logger,
  type ProcessInboxJobPayload,
  type RunCommand,
} from '../types.js';

export type CaptureSource =
  | 'inbox'
  | 'quick_capture'
  | 'hotkey_voice'
  | 'hotkey_screenshot'
  | 'drop'
  | 'paste'
  | 'checkin'
  | 'mcp'
  | 'import';

export const CAPTURE_COMMANDS = {
  text: 'capture_text',
  audio: 'capture_audio',
  image: 'capture_image',
  file: 'capture_file',
} as const satisfies Record<InboxKind, string>;

/** Attachment metadata sent to capture_audio / capture_image / capture_file. */
export interface AttachmentMetaInput {
  /** Relative to <userData>/attachments, e.g. "2026/12/01JF….webm". */
  path: string;
  mime: string;
  size: number;
  sha256: string;
  original_name: string;
  preview_path?: string;
}

/** Input shapes this module sends to the command bus (the app owns the Zod schemas). */
export interface CaptureTextCommandInput {
  text: string;
  source: CaptureSource;
}
export interface CaptureAttachmentCommandInput {
  attachment: AttachmentMetaInput;
  source: CaptureSource;
  /** Optional typed note that accompanies the attachment. */
  text?: string;
  duration_ms?: number;
}
export interface CaptureCommandOutput {
  id: string;
}

export interface CaptureServiceDeps {
  store: AttachmentStore;
  runCommand: RunCommand;
  enqueueJob: EnqueueJob;
  /** true when automatic AI processing is enabled and today's auto cap is not reached. */
  canAuto: () => boolean | Promise<boolean>;
  logger?: Logger;
  /** Max characters for a text capture. Default 100 000. */
  maxTextLength?: number;
}

export interface CaptureResult {
  itemId: string;
  kind: InboxKind;
  attachment?: StoredAttachment;
  autoQueued: boolean;
}

interface BaseCaptureOpts {
  source: CaptureSource;
  actor?: Actor;
  /** Optional note typed alongside an attachment. */
  text?: string;
}

export type AttachmentCaptureInput = Omit<SaveAttachmentInput, 'expectKind'> &
  BaseCaptureOpts & { durationMs?: number };

export class CaptureService {
  private readonly logger: Logger;
  private readonly maxText: number;

  constructor(private readonly deps: CaptureServiceDeps) {
    this.logger = deps.logger ?? silentLogger;
    this.maxText = deps.maxTextLength ?? 100_000;
  }

  async captureText(input: { text: string } & Omit<BaseCaptureOpts, 'text'>): Promise<CaptureResult> {
    const text = normalizeText(input.text);
    if (!text) throw new CaptureError('empty', 'Nothing to capture.');
    if (text.length > this.maxText) {
      throw new CaptureError('too_large', `Text is ${text.length} characters; the limit is ${this.maxText}.`);
    }
    const payload: CaptureTextCommandInput = { text, source: input.source };
    const itemId = await this.create(CAPTURE_COMMANDS.text, payload, input.actor);
    return { itemId, kind: 'text', autoQueued: await this.maybeAutoProcess(itemId) };
  }

  captureAudio(input: AttachmentCaptureInput): Promise<CaptureResult> {
    return this.captureAttachment(input, ['audio']);
  }

  captureImage(input: AttachmentCaptureInput): Promise<CaptureResult> {
    return this.captureAttachment(input, ['image']);
  }

  /**
   * Generic file (upload / drag-drop). Detected audio or images are routed to
   * capture_audio / capture_image so they get transcription / vision.
   */
  captureFile(input: AttachmentCaptureInput): Promise<CaptureResult> {
    return this.captureAttachment(input, ['audio', 'image', 'file']);
  }

  /** Manual "Process" / "Retry" button: always enqueues (bypasses the auto cap check). */
  async requestProcessing(itemId: string): Promise<void> {
    const payload: ProcessInboxJobPayload = { inboxItemId: itemId, auto: false };
    await this.deps.enqueueJob({ type: JOB_TYPE_PROCESS_INBOX, payload: { ...payload } });
  }

  private async captureAttachment(
    input: AttachmentCaptureInput,
    expect: AttachmentKind[],
  ): Promise<CaptureResult> {
    const { source, actor, text, durationMs, ...saveInput } = input;
    const attachment = await this.deps.store.save({ ...saveInput, expectKind: expect });
    const kind: InboxKind = attachment.kind;
    const payload: CaptureAttachmentCommandInput = {
      attachment: {
        path: attachment.relPath,
        mime: attachment.mime,
        size: attachment.size,
        sha256: attachment.sha256,
        original_name: attachment.originalName,
        ...(attachment.previewRelPath ? { preview_path: attachment.previewRelPath } : {}),
      },
      source,
      ...(text && normalizeText(text) ? { text: normalizeText(text).slice(0, this.maxText) } : {}),
      ...(durationMs !== undefined && Number.isFinite(durationMs)
        ? { duration_ms: Math.max(0, Math.round(durationMs)) }
        : {}),
    };
    let itemId: string;
    try {
      itemId = await this.create(CAPTURE_COMMANDS[kind], payload, actor);
    } catch (err) {
      // No inbox row points at the file → remove it so nothing is orphaned.
      await this.deps.store.remove(attachment.relPath).catch((e: unknown) =>
        this.logger.warn('orphan attachment cleanup failed', {
          relPath: attachment.relPath,
          error: String(e),
        }),
      );
      throw err;
    }
    return { itemId, kind, attachment, autoQueued: await this.maybeAutoProcess(itemId) };
  }

  private async create(command: string, input: unknown, actor: Actor = 'user'): Promise<string> {
    const res = await this.deps.runCommand<CaptureCommandOutput>(command, input, { actor });
    if (!res.ok) throw new CaptureError('command_failed', `${command} failed: ${res.error.message}`);
    if (!res.data || typeof res.data.id !== 'string') {
      throw new CaptureError('command_failed', `${command} returned no item id.`);
    }
    return res.data.id;
  }

  private async maybeAutoProcess(itemId: string): Promise<boolean> {
    let allowed = false;
    try {
      allowed = await this.deps.canAuto();
    } catch (err) {
      this.logger.warn('canAuto threw; leaving item for manual processing', { itemId, error: String(err) });
    }
    if (!allowed) return false;
    try {
      const payload: ProcessInboxJobPayload = { inboxItemId: itemId, auto: true };
      await this.deps.enqueueJob({ type: JOB_TYPE_PROCESS_INBOX, payload: { ...payload } });
      return true;
    } catch (err) {
      // The item already exists with status `new`; the user can press Process.
      this.logger.warn('enqueue failed after capture', { itemId, error: String(err) });
      return false;
    }
  }
}

function normalizeText(t: string): string {
  return (
    String(t ?? '')
      .replace(/\r\n?/g, '\n')
      // eslint-disable-next-line no-control-regex -- strips NUL on purpose
      .replace(/\u0000/g, '')
      .trim()
  );
}
