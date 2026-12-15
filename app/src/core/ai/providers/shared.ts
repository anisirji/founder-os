import type { z } from 'zod';
import { InvalidToolDefinitionError, UnsupportedMediaError } from '../errors.js';
import type {
  CallMeta,
  ChatRequest,
  ChatStreamEvent,
  ContentPart,
  LogUsage,
  ProviderName,
  ToolSpec,
  UsageEntry,
} from '../types.js';
import { estimateCost } from '../usage.js';

export const SUPPORTED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

export function assertImage(part: ContentPart): void {
  if (part.type === 'image' && !SUPPORTED_IMAGE_TYPES.has(part.mediaType)) {
    throw new UnsupportedMediaError(part.mediaType);
  }
}

const TOOL_NAME = /^[a-zA-Z0-9_-]{1,64}$/;

export function assertToolSpecs(tools: ToolSpec[]): void {
  const seen = new Set<string>();
  for (const t of tools) {
    if (!TOOL_NAME.test(t.name)) throw new InvalidToolDefinitionError(`Invalid tool name "${t.name}"`);
    if (seen.has(t.name)) throw new InvalidToolDefinitionError(`Duplicate tool name "${t.name}"`);
    seen.add(t.name);
  }
}

/** Format Zod issues compactly for the repair prompt. */
export function formatIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 20)
    .map((i) => `${i.path.length ? i.path.join('.') : '(root)'}: ${i.message}`)
    .join('; ');
}

export function repairInstruction(issues: string): string {
  return (
    `Your previous output did not pass validation: ${issues}\n` +
    'Return the corrected JSON object only, following the same schema. Keep every correct part unchanged.'
  );
}

/** Parse JSON from model text; tolerate ```json fences. */
export function parseJsonLoose(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  let t = text.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(t);
  if (fence?.[1] !== undefined) t = fence[1];
  try {
    return { ok: true, value: JSON.parse(t) };
  } catch (e) {
    return { ok: false, error: `invalid JSON (${(e as Error).message})` };
  }
}

export const REQUIRED_TOOL_NUDGE =
  'You must answer by calling one of the provided tools. Do not reply with plain text only.';

export interface UsageSinkCtx {
  provider: ProviderName;
  logUsage?: LogUsage;
  now: () => Date;
}

export async function emitUsage(ctx: UsageSinkCtx, meta: CallMeta, entry: UsageEntry): Promise<void> {
  if (!ctx.logUsage) return;
  await ctx.logUsage({
    at: ctx.now().toISOString(),
    purpose: meta.purpose,
    mode: meta.mode,
    request_id: meta.requestId,
    provider: ctx.provider,
    model: entry.model,
    input_tokens: entry.input_tokens,
    output_tokens: entry.output_tokens,
    cached_input_tokens: entry.cached_input_tokens,
    est_cost_usd: estimateCost(entry),
  });
}

export function resolveMeta(
  meta: Partial<CallMeta> | undefined,
  purpose: CallMeta['purpose'] | undefined,
  newId: () => string,
): CallMeta {
  return {
    purpose: meta?.purpose ?? purpose ?? 'chat',
    mode: meta?.mode ?? 'manual',
    requestId: meta?.requestId ?? newId(),
  };
}

export function defaultId(): string {
  return globalThis.crypto.randomUUID();
}

/** What a provider's streaming call reports while one model turn is arriving. */
export interface StreamSink {
  text(delta: string): void;
  tool(name: string): void;
}

/** Sink for one step of a streamed chat() call, or undefined (non-streaming). Listener errors never break a turn. */
export function streamSink(onStream: ChatRequest['onStream'], step: number): StreamSink | undefined {
  if (!onStream) return undefined;
  const safe = (e: ChatStreamEvent) => {
    try {
      onStream(e);
    } catch {
      /* progress is display-only */
    }
  };
  return {
    text: (text) => {
      if (text) safe({ type: 'text', step, text });
    },
    tool: (name) => safe({ type: 'tool', step, name }),
  };
}
