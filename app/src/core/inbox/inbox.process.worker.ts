/**
 * `inbox.process` job: transcribe (OpenAI) / read the image (ai.provider) / read a text file, then extract
 * proposed tasks, goals, events and updates (structured output) into `extractions`.
 *
 * The capture module's `createInboxProcessor` drives the status machine (processing → ready | needs_key |
 * failed | back to new when the daily auto cap is reached). Persistence goes through internal commands
 * (actor `system`) so change_log and db:changed fire. Payload `{ inboxItemId, auto }`: `auto: true` jobs are
 * queued by the capture commands and count against `ai.daily_auto_cap`; Process / Retry queue `auto: false`.
 */
import { readFileSync } from 'node:fs';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { CommandBus } from '../bus/bus';
import { ensureAi } from '../ai/runtime';
import type { ImageMime, RequestMode } from '../ai/types';
import { AttachmentStore } from '../capture/attachments/store';
import { createSipsConverter } from '../capture/attachments/heic';
import { classifyError as classifyAiError, NeedsKeyError as AiNeedsKeyError } from '../ai/errors';
import type { ProviderName } from '../ai/types';
import { settleInboxOutcome, withCaptureErrors } from '../capture/appAdapter';
import { FatalError } from '../capture/errors';
import { createInboxProcessor, type InboxPort } from '../capture/processing/worker';
import type { Db } from '../db/client';
import { extractions, inboxItems, projects } from '../db/schema';
import { defineWorker } from '../jobs/define';
import { getPlatform } from '../platform';
import { draftsFromExtraction, summarizeDrafts } from './extractions';

/** Max audio size the OpenAI transcription endpoint accepts. */
const TRANSCRIBE_MAX_BYTES = 25 * 1024 * 1024;

function inboxPort(db: Db, bus: CommandBus): InboxPort {
  const must = async (name: string, input: unknown) => {
    const res = await bus.runRaw(name, input, { actor: 'system' });
    if (!res.ok) throw new Error(`${name}: ${res.error.message}`);
  };
  return {
    async get(id) {
      const r = db
        .select()
        .from(inboxItems)
        .where(and(eq(inboxItems.id, id), isNull(inboxItems.deletedAt)))
        .get();
      return r
        ? {
            id: r.id,
            kind: r.kind,
            status: r.status,
            rawText: r.rawText,
            attachmentPath: r.attachmentPath,
            previewPath: r.previewPath,
            mime: r.mime,
            transcript: r.transcript,
          }
        : null;
    },
    setStatus: (id, status, opts) =>
      must('inbox_set_status', { id, status, ...(opts?.error !== undefined ? { error: opts.error } : {}) }),
    saveTranscript: (id, text, source) => must('inbox_set_transcript', { id, text, source }),
  };
}

/**
 * AI errors → capture worker errors. A rejected key (401/403) is treated like a missing key (`needs_key`,
 * Retry after fixing it in Settings) instead of a hard failure.
 */
function aiCall<T>(provider: () => ProviderName, fn: () => Promise<T>): Promise<T> {
  return withCaptureErrors(async () => {
    try {
      return await fn();
    } catch (e) {
      if (classifyAiError(e).code === 'auth') {
        const p = provider();
        throw new AiNeedsKeyError(
          p,
          `The ${p === 'openai' ? 'OpenAI' : 'Anthropic'} API key was rejected. Check it in Settings → AI, then press Retry.`,
        );
      }
      throw e;
    }
  });
}

const IMAGE_MIMES: Record<string, ImageMime> = {
  'image/png': 'image/png',
  'image/jpeg': 'image/jpeg',
  'image/gif': 'image/gif',
  'image/webp': 'image/webp',
};

export default defineWorker({
  type: 'inbox.process',
  payload: z.object({ inboxItemId: z.string(), auto: z.boolean().default(false) }),
  // The capture processor decides retries itself (and offline waits do not count), so allow plenty.
  maxAttempts: 10,
  baseDelayMs: 15_000,
  async run(payload, { db, bus, attempt }) {
    const ai = ensureAi({ db, bus });
    const mode: RequestMode = payload.auto ? 'auto' : 'manual';
    const mainProvider = () => ai.settings().provider;
    const store = new AttachmentStore({
      paths: { userData: getPlatform().paths.userData },
      imageConverter: createSipsConverter(),
    });
    const projectList = () =>
      db
        .select({ id: projects.id, name: projects.name })
        .from(projects)
        .where(isNull(projects.deletedAt))
        .all();
    const acceptedTitles = (itemId: string) =>
      db
        .select({ payload: extractions.payload })
        .from(extractions)
        .where(and(eq(extractions.inboxItemId, itemId), eq(extractions.status, 'accepted')))
        .all()
        .map((r) => String(r.payload.title ?? ''))
        .filter(Boolean);
    const save = async (itemId: string, drafts: ReturnType<typeof draftsFromExtraction>) => {
      const res = await bus.runRaw(
        'inbox_save_extractions',
        { inboxItemId: itemId, items: drafts },
        { actor: 'system' },
      );
      if (!res.ok) throw new FatalError(`Could not save the extracted items: ${res.error.message}`);
    };

    // Images are read and extracted in ONE vision call; the following text extraction is then skipped.
    const extractedByVision = new Set<string>();

    const handle = createInboxProcessor({
      inbox: inboxPort(db, bus),
      store,
      maxAttempts: 6,
      transcribe: ({ absPath, mime }) =>
        aiCall(
          () => 'openai',
          async () => {
            const size = readFileSync(absPath).byteLength;
            if (size > TRANSCRIBE_MAX_BYTES)
              throw new FatalError(
                'This recording is larger than 25 MB, which is the transcription limit. Split it and capture the parts.',
              );
            const res = await ai.service.transcribe({ source: absPath, mime }, mode);
            return { text: res.text };
          },
        ),
      describeImage: ({ itemId, absPath, mime }) =>
        aiCall(mainProvider, async () => {
          const mediaType = IMAGE_MIMES[mime];
          if (!mediaType) throw new FatalError(`Images of type ${mime} cannot be analysed.`);
          const data = readFileSync(absPath).toString('base64');
          const item = db.select().from(inboxItems).where(eq(inboxItems.id, itemId)).get();
          const res = await ai.service.extractInbox(
            {
              text: item?.rawText ?? null,
              images: [{ mediaType, data }],
              alreadyAccepted: acceptedTitles(itemId),
            },
            mode,
          );
          const drafts = draftsFromExtraction(res.value, projectList());
          await save(itemId, drafts);
          extractedByVision.add(itemId);
          return { text: summarizeDrafts(drafts) || '(nothing readable found)' };
        }),
      extract: ({ itemId, kind, text }) =>
        aiCall(mainProvider, async () => {
          if (extractedByVision.has(itemId)) return null;
          const res = await ai.service.extractInbox(
            {
              ...(kind === 'text' ? { text } : { transcript: text }),
              alreadyAccepted: acceptedTitles(itemId),
            },
            mode,
          );
          await save(itemId, draftsFromExtraction(res.value, projectList()));
          return res.value;
        }),
    });

    settleInboxOutcome(
      await handle({ payload: { inboxItemId: payload.inboxItemId, auto: payload.auto }, attempt }),
    );
  },
});
