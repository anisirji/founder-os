import { NeedsKeyError } from './errors.js';
import { DEFAULT_MODELS } from './models.js';
import { createAnthropicProvider } from './providers/anthropic.js';
import { createOpenAIProvider } from './providers/openai.js';
import { createTranscriber, type Transcriber } from './transcribe.js';
import type { AiProvider, LogUsage, ProviderName } from './types.js';

/**
 * Settings the app reads from its `preferences`/settings store and safeStorage.
 * Maps to: ai.provider, ai.key.anthropic, ai.key.openai, ai.model.anthropic, ai.model.openai,
 * ai.model.transcribe, ai.dailyAutoCap.
 */
export interface AiSettings {
  provider: ProviderName;
  keys: { anthropic?: string | null; openai?: string | null };
  models?: { anthropic?: string | null; openai?: string | null; transcribe?: string | null };
  dailyAutoCap?: number | null;
}

export interface AiDeps {
  logUsage?: LogUsage;
  /** HTTP override (tests). */
  fetch?: typeof globalThis.fetch;
  baseURLs?: { anthropic?: string; openai?: string };
  maxRetries?: number;
  timeoutMs?: number;
  now?: () => Date;
  newId?: () => string;
  /** Anthropic server-side refusal fallback (default true). */
  refusalFallback?: boolean;
  /** Replaces the HTTP providers entirely (the browser demo's scripted provider). */
  createProvider?: (settings: AiSettings) => AiProvider;
}

export function resolveModel(settings: AiSettings, provider: ProviderName = settings.provider): string {
  const m = settings.models?.[provider];
  return m && m.trim() ? m.trim() : DEFAULT_MODELS[provider];
}

/** Picks the provider from `ai.provider`. Throws NeedsKeyError if that provider's key is missing. */
export function createAiProvider(settings: AiSettings, deps: AiDeps = {}): AiProvider {
  if (deps.createProvider) return deps.createProvider(settings);
  const common = {
    model: resolveModel(settings),
    ...(deps.logUsage ? { logUsage: deps.logUsage } : {}),
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
    ...(deps.maxRetries !== undefined ? { maxRetries: deps.maxRetries } : {}),
    ...(deps.timeoutMs !== undefined ? { timeoutMs: deps.timeoutMs } : {}),
    ...(deps.now ? { now: deps.now } : {}),
    ...(deps.newId ? { newId: deps.newId } : {}),
  };
  switch (settings.provider) {
    case 'anthropic':
      if (!settings.keys.anthropic) throw new NeedsKeyError('anthropic');
      return createAnthropicProvider({
        ...common,
        apiKey: settings.keys.anthropic,
        ...(deps.baseURLs?.anthropic ? { baseURL: deps.baseURLs.anthropic } : {}),
        ...(deps.refusalFallback !== undefined ? { refusalFallback: deps.refusalFallback } : {}),
      });
    case 'openai':
      if (!settings.keys.openai) throw new NeedsKeyError('openai');
      return createOpenAIProvider({
        ...common,
        apiKey: settings.keys.openai,
        ...(deps.baseURLs?.openai ? { baseURL: deps.baseURLs.openai } : {}),
      });
    default: {
      const never: never = settings.provider;
      throw new Error(`Unknown AI provider: ${String(never)}`);
    }
  }
}

/** Transcription is always OpenAI (DECISIONS #3), independent of `ai.provider`. */
export function createTranscriberFromSettings(settings: AiSettings, deps: AiDeps = {}): Transcriber {
  return createTranscriber({
    openaiApiKey: settings.keys.openai ?? undefined,
    model: settings.models?.transcribe?.trim() || DEFAULT_MODELS.transcribe,
    ...(deps.logUsage ? { logUsage: deps.logUsage } : {}),
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
    ...(deps.baseURLs?.openai ? { baseURL: deps.baseURLs.openai } : {}),
    ...(deps.maxRetries !== undefined ? { maxRetries: deps.maxRetries } : {}),
    ...(deps.timeoutMs !== undefined ? { timeoutMs: deps.timeoutMs } : {}),
    ...(deps.now ? { now: deps.now } : {}),
    ...(deps.newId ? { newId: deps.newId } : {}),
  });
}
