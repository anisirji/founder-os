import Anthropic from '@anthropic-ai/sdk';
import type {
  BetaContentBlockParam,
  BetaMessage,
  MessageCreateParamsNonStreaming,
  BetaMessageParam,
  BetaTextBlockParam,
  BetaImageBlockParam,
  BetaTool,
  BetaToolResultBlockParam,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { z } from 'zod';
import { AiRefusalError, NeedsKeyError, OutputTruncatedError, StructuredOutputError } from '../errors.js';
import { DEFAULT_EFFORT, DEFAULT_MODELS, anthropicCaps } from '../models.js';
import { fillOmittedNulls, toProviderSchema } from '../schema/jsonSchema.js';
import type {
  AiProvider,
  CallMeta,
  ChatMessage,
  ChatRequest,
  ChatResult,
  ContentPart,
  Effort,
  LogUsage,
  NeedsConfirmation,
  StructuredRequest,
  StructuredResult,
  ToolCallRecord,
  ToolOutcome,
  UsageEntry,
} from '../types.js';
import { addToReport, emptyReport } from '../usage.js';
import {
  REQUIRED_TOOL_NUDGE,
  assertImage,
  assertToolSpecs,
  defaultId,
  emitUsage,
  formatIssues,
  parseJsonLoose,
  repairInstruction,
  resolveMeta,
  streamSink,
  type StreamSink,
} from './shared.js';

export interface AnthropicProviderOptions {
  apiKey: string | undefined;
  model?: string;
  logUsage?: LogUsage;
  /** Inject for tests (HTTP-level mock). */
  fetch?: typeof globalThis.fetch;
  baseURL?: string;
  /** SDK-level retries for 408/409/429/5xx (default 2). The job queue retries on top. */
  maxRetries?: number;
  timeoutMs?: number;
  /** Server-side refusal fallback (`fallbacks: "default"`) on models that support it. Default true. */
  refusalFallback?: boolean;
  /** Default max_tokens for non-streaming calls. */
  maxOutputTokens?: number;
  now?: () => Date;
  newId?: () => string;
}

const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

export function createAnthropicProvider(opts: AnthropicProviderOptions): AiProvider {
  if (!opts.apiKey) throw new NeedsKeyError('anthropic');
  const model = opts.model || DEFAULT_MODELS.anthropic;
  const caps = anthropicCaps(model);
  const client = new Anthropic({
    apiKey: opts.apiKey,
    maxRetries: opts.maxRetries ?? 2,
    timeout: opts.timeoutMs ?? 120_000,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    ...(opts.baseURL ? { baseURL: opts.baseURL } : {}),
  });
  const now = opts.now ?? (() => new Date());
  const newId = opts.newId ?? defaultId;
  const sink = { provider: 'anthropic' as const, logUsage: opts.logUsage, now };
  const useFallback = (opts.refusalFallback ?? true) && caps.refusalFallback;

  function baseParams(system: string, effort: Effort | undefined, maxTokens: number | undefined) {
    const params: Omit<MessageCreateParamsNonStreaming, 'messages'> = {
      model,
      max_tokens: maxTokens ?? opts.maxOutputTokens ?? 16_000,
      // Stable system prompt first so it can be cached; volatile context goes in messages.
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    };
    if (caps.effort && effort) params.output_config = { effort };
    if (useFallback) {
      params.betas = [FALLBACK_BETA];
      params.fallbacks = 'default';
    }
    return params;
  }

  /** Streams one turn: text deltas and tool-call starts go to `live`; resolves with the same message as create(). */
  async function streamed(params: MessageCreateParamsNonStreaming, live: StreamSink, signal?: AbortSignal) {
    const stream = client.beta.messages.stream(params, signal ? { signal } : undefined);
    stream.on('text', (delta) => live.text(delta));
    stream.on('streamEvent', (ev) => {
      if (ev.type === 'content_block_start' && ev.content_block.type === 'tool_use')
        live.tool(ev.content_block.name);
    });
    return (await stream.finalMessage()) as BetaMessage;
  }

  async function call(
    params: MessageCreateParamsNonStreaming,
    meta: CallMeta,
    signal?: AbortSignal,
    live?: StreamSink,
  ) {
    const resp = live
      ? await streamed(params, live, signal)
      : await client.beta.messages.create(params, signal ? { signal } : undefined);
    const entry = usageOf(resp);
    await emitUsage(sink, meta, entry);
    if (resp.stop_reason === 'refusal') {
      const details = resp.stop_details as { category?: string | null; explanation?: string | null } | null;
      throw new AiRefusalError(
        details?.explanation || 'The model declined this request.',
        details?.category ?? null,
      );
    }
    return { resp, entry };
  }

  return {
    name: 'anthropic',
    model,

    async chat(req: ChatRequest, metaIn?: Partial<CallMeta>): Promise<ChatResult> {
      const meta = resolveMeta(metaIn, req.purpose, newId);
      const tools = req.tools ?? [];
      assertToolSpecs(tools);
      const effort = req.effort ?? DEFAULT_EFFORT[meta.purpose];
      const choice = tools.length ? (req.toolChoice ?? 'auto') : 'none';
      const forced = choice === 'required' && caps.forcedToolChoice;
      const system =
        choice === 'required' && !forced ? `${req.system}\n\n${REQUIRED_TOOL_NUDGE}` : req.system;

      const params = baseParams(system, effort, req.maxOutputTokens);
      if (tools.length) {
        params.tools = tools.map((t): BetaTool => ({
          name: t.name,
          description: t.description,
          input_schema: toProviderSchema(t.input, 'anthropic-tool').schema as BetaTool['input_schema'],
        }));
        params.tool_choice =
          choice === 'none' ? { type: 'none' } : forced ? { type: 'any' } : { type: 'auto' };
      }

      const messages: BetaMessageParam[] = req.messages.map(toAnthropicMessage);
      const maxSteps = req.maxSteps ?? 8;
      let report = emptyReport(model);
      const records: ToolCallRecord[] = [];
      const pending: NeedsConfirmation[] = [];
      let lastText = '';
      let finish: ChatResult['finish'] = 'max_steps';
      let nudged = false;

      for (let step = 0; step < maxSteps; step++) {
        // After the first required call, let the model finish freely.
        if (forced && records.length > 0) params.tool_choice = { type: 'auto' };
        const { resp, entry } = await call(
          { ...params, messages },
          meta,
          req.signal,
          streamSink(req.onStream, step),
        );
        report = addToReport(report, entry);
        // Append the full content (append-only history keeps thinking blocks valid).
        messages.push({ role: 'assistant', content: resp.content as BetaContentBlockParam[] });
        const text = textOf(resp);
        if (text) lastText = text;

        if (resp.stop_reason === 'pause_turn') continue;
        const uses = resp.content.filter((b) => b.type === 'tool_use');
        if (uses.length === 0) {
          if (choice === 'required' && records.length === 0 && !nudged) {
            nudged = true;
            messages.push({ role: 'user', content: REQUIRED_TOOL_NUDGE });
            continue;
          }
          finish = resp.stop_reason === 'max_tokens' ? 'max_tokens' : 'end';
          break;
        }

        const results: BetaToolResultBlockParam[] = [];
        // Sequential: commands write to one DB and later calls may depend on earlier ones.
        for (const use of uses) {
          if (use.type !== 'tool_use') continue;
          const callRec = { id: use.id, name: use.name, input: use.input };
          const outcome = req.onToolCall
            ? await safeHandle(() => req.onToolCall!(callRec))
            : { content: JSON.stringify({ error: 'No tool executor configured.' }), isError: true };
          records.push({ call: callRec, outcome });
          if (outcome.needsConfirmation) pending.push(outcome.needsConfirmation);
          results.push({
            type: 'tool_result',
            tool_use_id: use.id,
            content: outcome.content,
            ...(outcome.isError ? { is_error: true } : {}),
          });
        }
        // All results of one turn go back in a single user message.
        messages.push({ role: 'user', content: results });
      }

      return { text: lastText, toolCalls: records, pendingConfirmations: pending, usage: report, finish };
    },

    async structured<T extends z.ZodType>(
      req: StructuredRequest<T>,
      metaIn?: Partial<CallMeta>,
    ): Promise<StructuredResult<z.infer<T>>> {
      const meta = resolveMeta(metaIn, req.purpose, newId);
      const conv = toProviderSchema(req.schema, 'anthropic-structured');
      const system = conv.strictCompatible
        ? req.system
        : `${req.system}\n\nReply with one JSON object matching this JSON Schema:\n${JSON.stringify(conv.original)}`;
      const params = baseParams(system, req.effort ?? DEFAULT_EFFORT[meta.purpose], req.maxOutputTokens);
      if (conv.strictCompatible) {
        params.output_config = {
          ...(params.output_config ?? {}),
          format: { type: 'json_schema', schema: conv.schema },
        };
      }
      const messages: BetaMessageParam[] = [{ role: 'user', content: toAnthropicContent(req.input) }];
      const attempts = 1 + (req.repairAttempts ?? 1);
      let report = emptyReport(model);
      let lastIssues = '';
      let lastRaw = '';

      for (let attempt = 0; attempt < attempts; attempt++) {
        const { resp, entry } = await call({ ...params, messages }, meta, req.signal);
        report = addToReport(report, entry);
        if (resp.stop_reason === 'max_tokens') throw new OutputTruncatedError();
        lastRaw = textOf(resp);
        const parsed = parseJsonLoose(lastRaw);
        if (parsed.ok) {
          const result = req.schema.safeParse(fillOmittedNulls(conv.original, parsed.value));
          if (result.success)
            return { value: result.data as z.infer<T>, usage: report, repaired: attempt > 0 };
          lastIssues = formatIssues(result.error);
        } else {
          lastIssues = parsed.error;
        }
        messages.push({ role: 'assistant', content: resp.content as BetaContentBlockParam[] });
        messages.push({ role: 'user', content: repairInstruction(lastIssues) });
      }
      throw new StructuredOutputError(lastIssues, lastRaw);
    },
  };
}

async function safeHandle(fn: () => Promise<ToolOutcome>) {
  try {
    return await fn();
  } catch (e) {
    return { content: JSON.stringify({ error: (e as Error).message || 'Tool failed' }), isError: true };
  }
}

function textOf(resp: BetaMessage): string {
  return resp.content
    .filter((b) => b.type === 'text')
    .map((b) => (b.type === 'text' ? b.text : ''))
    .join('')
    .trim();
}

function usageOf(resp: BetaMessage): UsageEntry {
  const u = resp.usage;
  const cacheRead = u.cache_read_input_tokens ?? 0;
  const cacheWrite = u.cache_creation_input_tokens ?? 0;
  return {
    model: resp.model,
    // Anthropic input_tokens excludes cached tokens; report the total.
    input_tokens: u.input_tokens + cacheRead + cacheWrite,
    output_tokens: u.output_tokens,
    cached_input_tokens: cacheRead,
    cache_write_tokens: cacheWrite,
  };
}

function toAnthropicContent(
  input: string | ContentPart[],
): string | Array<BetaTextBlockParam | BetaImageBlockParam> {
  if (typeof input === 'string') return input;
  return input.map((p) => {
    assertImage(p);
    return p.type === 'text'
      ? { type: 'text' as const, text: p.text }
      : {
          type: 'image' as const,
          source: { type: 'base64' as const, media_type: p.mediaType, data: p.data },
        };
  });
}

function toAnthropicMessage(m: ChatMessage): BetaMessageParam {
  return m.role === 'user'
    ? { role: 'user', content: toAnthropicContent(m.content) }
    : { role: 'assistant', content: m.content };
}
