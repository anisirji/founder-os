import type { z } from 'zod';

export type ProviderName = 'anthropic' | 'openai';

/** Why a request was made. Logged with usage; also picks default effort. */
export type AiPurpose =
  | 'inbox_extraction'
  | 'checkin_interpretation'
  | 'plan_day'
  | 'review'
  | 'chat'
  | 'vision'
  | 'transcription'
  | 'smoke';

/** `auto` requests count against the daily cap; `manual` (user clicked) bypass it. */
export type RequestMode = 'auto' | 'manual';

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** Supported image input types (both providers). HEIC must be converted by the caller. */
export type ImageMime = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

export type ContentPart =
  | { type: 'text'; text: string }
  /** base64 data without a `data:` prefix */
  | { type: 'image'; mediaType: ImageMime; data: string };

/**
 * Provider-neutral conversation history. Only plain user/assistant turns are kept between
 * chat() calls; tool calls inside one chat() call are handled by the provider loop.
 */
export type ChatMessage =
  { role: 'user'; content: string | ContentPart[] } | { role: 'assistant'; content: string };

/** A tool the model may call. `input` is the authoritative Zod schema (validated client-side). */
export interface ToolSpec {
  name: string;
  description: string;
  input: z.ZodType;
}

export interface ToolCall {
  id: string;
  name: string;
  /** Raw parsed arguments as the model produced them (already de-nulled for OpenAI strict). */
  input: unknown;
}

export interface NeedsConfirmation {
  status: 'needs_confirmation';
  confirmation_id: string;
  command: string;
  input: unknown;
  entity_count: number;
  reason: string;
  /** Optional preview/diff produced by the injected previewer (e.g. propose_schedule output). */
  preview?: unknown;
}

export interface ToolOutcome {
  /** Sent back to the model (JSON string). */
  content: string;
  isError: boolean;
  /** Set when the call was gated instead of executed. */
  needsConfirmation?: NeedsConfirmation;
  /** Command data when executed successfully (for the UI). */
  data?: unknown;
}

export type ToolHandler = (call: ToolCall) => Promise<ToolOutcome>;

export type ToolChoice = 'auto' | 'none' | 'required';

/**
 * Live progress of a streamed chat() call. `step` is the model round-trip (0, 1, … in the tool loop); the text of a
 * step arrives as deltas, and a later step's text replaces an earlier one (like `ChatResult.text`, the last step
 * with text wins). `tool` fires when the model starts writing a tool call, before it runs.
 */
export type ChatStreamEvent =
  { type: 'text'; step: number; text: string } | { type: 'tool'; step: number; name: string };

export interface ChatRequest {
  system: string;
  messages: ChatMessage[];
  tools?: ToolSpec[];
  /** `required` = the model must call at least one tool before finishing. */
  toolChoice?: ToolChoice;
  /** Executes tool calls. Required when tools are given. */
  onToolCall?: ToolHandler;
  /** Max model round-trips in one chat() call (default 8). */
  maxSteps?: number;
  purpose?: AiPurpose;
  effort?: Effort;
  maxOutputTokens?: number;
  signal?: AbortSignal;
  /** When set, model turns are streamed and progress is reported here; the result is the same as without it. */
  onStream?: (e: ChatStreamEvent) => void;
}

export interface ToolCallRecord {
  call: ToolCall;
  outcome: ToolOutcome;
}

export interface ChatResult {
  text: string;
  toolCalls: ToolCallRecord[];
  pendingConfirmations: NeedsConfirmation[];
  usage: UsageReport;
  /** 'end' normal finish, 'max_steps' loop limit hit, 'max_tokens' output truncated */
  finish: 'end' | 'max_steps' | 'max_tokens';
}

export interface StructuredRequest<T extends z.ZodType> {
  system: string;
  /** Text, or mixed text + images (vision). */
  input: string | ContentPart[];
  schema: T;
  /** Name for the schema (OpenAI requires one). Default 'output'. */
  schemaName?: string;
  purpose?: AiPurpose;
  effort?: Effort;
  maxOutputTokens?: number;
  /** Number of repair attempts on validation failure (default 1). */
  repairAttempts?: number;
  signal?: AbortSignal;
}

export interface StructuredResult<T> {
  value: T;
  usage: UsageReport;
  repaired: boolean;
}

/** Usage for one API call. */
export interface UsageEntry {
  model: string;
  input_tokens: number;
  output_tokens: number;
  /** Portion of input_tokens served from cache (cheaper). */
  cached_input_tokens: number;
  /** Portion of input_tokens written to cache (Anthropic cache creation). */
  cache_write_tokens: number;
}

/** Aggregate usage for one chat()/structured() call (may span several API calls). */
export interface UsageReport {
  input_tokens: number;
  output_tokens: number;
  model: string;
  calls: number;
  est_cost_usd: number | null;
}

/** Row handed to the injected logUsage sink (maps onto the `ai_usage` table). */
export interface UsageRecord {
  at: string;
  purpose: AiPurpose;
  mode: RequestMode;
  /** Groups the API calls of one logical request (used for the daily auto cap). */
  request_id: string;
  provider: ProviderName;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cached_input_tokens: number;
  est_cost_usd: number | null;
  /** Transcription only. */
  audio_seconds?: number;
}

export type LogUsage = (record: UsageRecord) => void | Promise<void>;

/** Per-call metadata the provider needs to log usage. */
export interface CallMeta {
  purpose: AiPurpose;
  mode: RequestMode;
  requestId: string;
}

export interface AiProvider {
  readonly name: ProviderName;
  readonly model: string;
  chat(req: ChatRequest, meta?: Partial<CallMeta>): Promise<ChatResult>;
  structured<T extends z.ZodType>(
    req: StructuredRequest<T>,
    meta?: Partial<CallMeta>,
  ): Promise<StructuredResult<z.infer<T>>>;
}
