import type { AiPurpose, Effort, ProviderName } from './types.js';

/** Default model IDs per provider. All are plain strings so Settings can override them. */
export const DEFAULT_MODELS = {
  // DECISIONS §23: Sonnet for everything by default; Opus stays selectable in Settings.
  anthropic: 'claude-sonnet-5-5',
  openai: 'gpt-6.2-sol',
  transcribe: 'gpt-transcribe',
} as const;

/** Default effort per task. Extraction/review are short, well-specified jobs. */
export const DEFAULT_EFFORT: Record<AiPurpose, Effort> = {
  inbox_extraction: 'low',
  checkin_interpretation: 'low',
  vision: 'low',
  review: 'low',
  plan_day: 'medium',
  chat: 'medium',
  transcription: 'low',
  smoke: 'low',
};

export interface ModelPrice {
  /** USD per 1M uncached input tokens */
  input: number;
  /** USD per 1M output tokens */
  output: number;
  /** USD per 1M cache-read input tokens (defaults to input) */
  cachedInput?: number;
  /** USD per 1M cache-write input tokens (defaults to input) */
  cacheWrite?: number;
  /** USD per audio minute (transcription models) */
  perAudioMinute?: number;
}

/**
 * Price table (USD). Sources: Anthropic model table (cached 2026-09-25) and
 * developers.openai.com/api/docs/models (checked 2026-12-14). Update when prices change.
 * Notes: Anthropic 5-minute cache writes are 1.25x input. OpenAI doubles rates above
 * 272K input tokens; we never send prompts that large, so it is not modelled.
 */
export const PRICES: Record<string, ModelPrice> = {
  // Anthropic
  'claude-fable-5-1': { input: 10, output: 50, cachedInput: 0.25, cacheWrite: 12.5 },
  'claude-fable-5': { input: 10, output: 50, cachedInput: 1, cacheWrite: 12.5 },
  'claude-opus-5-5': { input: 4, output: 20, cachedInput: 0.2, cacheWrite: 5 },
  'claude-opus-5': { input: 5, output: 25, cachedInput: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-8': { input: 5, output: 25, cachedInput: 0.5, cacheWrite: 6.25 },
  'claude-sonnet-5-5': { input: 2, output: 10, cachedInput: 0.2, cacheWrite: 2.5 },
  'claude-sonnet-5': { input: 2, output: 10, cachedInput: 0.2, cacheWrite: 2.5 },
  'claude-sonnet-4-6': { input: 3, output: 15, cachedInput: 0.3, cacheWrite: 3.75 },
  'claude-haiku-4-5': { input: 1, output: 5, cachedInput: 0.1, cacheWrite: 1.25 },
  // OpenAI
  'gpt-6.3-astra': { input: 8, output: 40 },
  'gpt-6.2-sol': { input: 2, output: 10, cachedInput: 0.1, cacheWrite: 2.5 },
  'gpt-6.1-terra': { input: 1, output: 5 },
  'gpt-6-luna': { input: 0.1, output: 0.5 },
  'gpt-transcribe': { input: 0, output: 0, perAudioMinute: 0.0045 },
};

export function priceFor(model: string): ModelPrice | undefined {
  return PRICES[model];
}

/** Anthropic models that reject forced tool_choice (`any`/`tool`) with a 400. */
const ANTHROPIC_NO_FORCED_TOOL = [
  /^claude-opus-5-5/,
  /^claude-sonnet-5-5/,
  /^claude-fable-5-1/,
  /^claude-mythos-5-1/,
];
/** Anthropic models that accept the server-side refusal fallback (`fallbacks: "default"`). */
const ANTHROPIC_FALLBACK = [/^claude-opus-5-5/, /^claude-opus-5$/, /^claude-fable-5-1/, /^claude-sonnet-5-5/];
/** Anthropic models that accept output_config.effort. */
const ANTHROPIC_NO_EFFORT = [/^claude-haiku/, /^claude-sonnet-4-5/, /^claude-3/];

export interface ModelCaps {
  forcedToolChoice: boolean;
  refusalFallback: boolean;
  effort: boolean;
}

export function anthropicCaps(model: string): ModelCaps {
  return {
    forcedToolChoice: !ANTHROPIC_NO_FORCED_TOOL.some((r) => r.test(model)),
    refusalFallback: ANTHROPIC_FALLBACK.some((r) => r.test(model)),
    effort: !ANTHROPIC_NO_EFFORT.some((r) => r.test(model)),
  };
}

export function defaultModelFor(provider: ProviderName): string {
  return DEFAULT_MODELS[provider];
}
