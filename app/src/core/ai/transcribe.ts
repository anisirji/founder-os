import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type OpenAI from 'openai';
import { toFile } from 'openai';
import { NeedsKeyError, UnsupportedMediaError } from './errors.js';
import { DEFAULT_MODELS } from './models.js';
import { createOpenAIClient } from './providers/openai.js';
import { defaultId } from './providers/shared.js';
import type { CallMeta, LogUsage } from './types.js';
import { estimateAudioCost, estimateCost } from './usage.js';

/** Audio types accepted by the inbox (SPEC §7) mapped to file extensions. */
export const AUDIO_MIME_EXT: Record<string, string> = {
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/webm': 'webm',
  'video/webm': 'webm',
  'audio/ogg': 'ogg',
};

export interface TranscribeOptions {
  /** OpenAI key. Transcription ALWAYS uses OpenAI, whatever `ai.provider` is (DECISIONS #3). */
  openaiApiKey: string | undefined;
  model?: string;
  logUsage?: LogUsage;
  fetch?: typeof globalThis.fetch;
  baseURL?: string;
  maxRetries?: number;
  timeoutMs?: number;
  now?: () => Date;
  newId?: () => string;
  client?: OpenAI;
}

export interface TranscribeInput {
  /** Absolute path to the attachment, or the raw bytes. */
  source: string | Uint8Array;
  mime: string;
  /** Optional hints: project names, jargon (improves accuracy). */
  keywords?: string[];
  /** ISO-639-1 language hint, e.g. 'en'. */
  language?: string;
  /** Known audio length; used for cost when the API does not return a duration. */
  durationSec?: number;
  signal?: AbortSignal;
}

export interface TranscribeResult {
  text: string;
  model: string;
  audioSeconds: number | null;
  est_cost_usd: number | null;
}

export type Transcriber = (input: TranscribeInput, meta?: Partial<CallMeta>) => Promise<TranscribeResult>;

/**
 * Build a transcriber. Throws NeedsKeyError lazily on call (not on construction) so the app
 * can always create one and mark audio items `needs_key` when it throws.
 */
export function createTranscriber(opts: TranscribeOptions): Transcriber {
  const model = opts.model || DEFAULT_MODELS.transcribe;
  const now = opts.now ?? (() => new Date());
  const newId = opts.newId ?? defaultId;

  return async function transcribe(input, metaIn) {
    if (!opts.client && !opts.openaiApiKey) throw new NeedsKeyError('openai');
    const ext = AUDIO_MIME_EXT[input.mime.toLowerCase()];
    if (!ext) throw new UnsupportedMediaError(input.mime);
    const client = opts.client ?? createOpenAIClient({ ...opts, apiKey: opts.openaiApiKey });

    const bytes = typeof input.source === 'string' ? await readFile(input.source) : input.source;
    const name = typeof input.source === 'string' ? basename(input.source) : `audio.${ext}`;
    const file = await toFile(bytes, name, { type: input.mime });

    const resp = await client.audio.transcriptions.create(
      {
        file,
        model,
        response_format: 'json',
        ...(input.language ? { language: input.language } : {}),
        ...vocabularyParams(model, input.keywords),
      },
      input.signal ? { signal: input.signal } : undefined,
    );

    const usage = (resp as { usage?: unknown }).usage as
      | { type: 'duration'; seconds: number }
      | { type: 'tokens'; input_tokens: number; output_tokens: number }
      | undefined;
    let audioSeconds: number | null = input.durationSec ?? null;
    let cost: number | null = null;
    let inTok = 0;
    let outTok = 0;
    if (usage?.type === 'duration') audioSeconds = usage.seconds;
    if (usage?.type === 'tokens') {
      inTok = usage.input_tokens;
      outTok = usage.output_tokens;
      cost = estimateCost({
        model,
        input_tokens: inTok,
        output_tokens: outTok,
        cached_input_tokens: 0,
        cache_write_tokens: 0,
      });
    }
    if (cost === null && audioSeconds !== null) cost = estimateAudioCost(model, audioSeconds);

    if (opts.logUsage) {
      await opts.logUsage({
        at: now().toISOString(),
        purpose: 'transcription',
        mode: metaIn?.mode ?? 'manual',
        request_id: metaIn?.requestId ?? newId(),
        provider: 'openai',
        model,
        input_tokens: inTok,
        output_tokens: outTok,
        cached_input_tokens: 0,
        est_cost_usd: cost,
        ...(audioSeconds !== null ? { audio_seconds: audioSeconds } : {}),
      });
    }

    return { text: (resp as { text: string }).text.trim(), model, audioSeconds, est_cost_usd: cost };
  };
}

/**
 * Vocabulary hints (project names, jargon) so "Side project" is not heard as "strategic".
 * `gpt-transcribe` takes a `keywords` list; older transcription models only take a free-text `prompt`.
 */
export function vocabularyParams(
  model: string,
  keywords: string[] | undefined,
): { keywords?: string[]; prompt?: string } {
  const words = [...new Set((keywords ?? []).map((k) => k.trim()).filter(Boolean))].slice(0, 50);
  if (!words.length) return {};
  if (/^gpt-transcribe/.test(model)) return { keywords: words };
  return { prompt: `Names and terms that may appear: ${words.join(', ')}.` };
}
