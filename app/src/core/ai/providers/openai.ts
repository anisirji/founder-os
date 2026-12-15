import OpenAI from 'openai';
import type {
  FunctionTool,
  Response,
  ResponseCreateParamsNonStreaming,
  ResponseInputItem,
  ResponseInputMessageContentList,
} from 'openai/resources/responses/responses';
import type { z } from 'zod';
import { AiRefusalError, NeedsKeyError, OutputTruncatedError, StructuredOutputError } from '../errors.js';
import { DEFAULT_EFFORT, DEFAULT_MODELS } from '../models.js';
import { stripOptionalNulls, toProviderSchema, type JsonSchema } from '../schema/jsonSchema.js';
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

export interface OpenAIProviderOptions {
  apiKey: string | undefined;
  model?: string;
  logUsage?: LogUsage;
  fetch?: typeof globalThis.fetch;
  baseURL?: string;
  maxRetries?: number;
  timeoutMs?: number;
  maxOutputTokens?: number;
  now?: () => Date;
  newId?: () => string;
  /** Pre-built client (tests / sharing with transcription). */
  client?: OpenAI;
}

export function createOpenAIClient(
  opts: Pick<OpenAIProviderOptions, 'apiKey' | 'fetch' | 'baseURL' | 'maxRetries' | 'timeoutMs'>,
): OpenAI {
  if (!opts.apiKey) throw new NeedsKeyError('openai');
  return new OpenAI({
    apiKey: opts.apiKey,
    maxRetries: opts.maxRetries ?? 2,
    timeout: opts.timeoutMs ?? 120_000,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    ...(opts.baseURL ? { baseURL: opts.baseURL } : {}),
  });
}

export function createOpenAIProvider(opts: OpenAIProviderOptions): AiProvider {
  const client = opts.client ?? createOpenAIClient(opts);
  const model = opts.model || DEFAULT_MODELS.openai;
  const now = opts.now ?? (() => new Date());
  const newId = opts.newId ?? defaultId;
  const sink = { provider: 'openai' as const, logUsage: opts.logUsage, now };

  function baseParams(
    system: string,
    effort: Effort | undefined,
    maxTokens: number | undefined,
    purpose: string,
  ) {
    const params: Omit<ResponseCreateParamsNonStreaming, 'input'> = {
      model,
      instructions: system,
      store: false,
      // store:false → reasoning must travel with the request between tool-loop steps.
      include: ['reasoning.encrypted_content'],
      max_output_tokens: maxTokens ?? opts.maxOutputTokens ?? 16_000,
      prompt_cache_key: `founder-os:${purpose}`,
    };
    if (effort) params.reasoning = { effort };
    return params;
  }

  /** Streams one turn: text deltas and function-call starts go to `live`; resolves with the final Response. */
  async function streamed(params: ResponseCreateParamsNonStreaming, live: StreamSink, signal?: AbortSignal) {
    const stream = await client.responses.create(
      { ...params, stream: true },
      signal ? { signal } : undefined,
    );
    let final: Response | null = null;
    for await (const ev of stream) {
      if (ev.type === 'response.output_text.delta') live.text(ev.delta);
      else if (ev.type === 'response.output_item.added' && ev.item.type === 'function_call')
        live.tool(ev.item.name);
      else if (
        ev.type === 'response.completed' ||
        ev.type === 'response.incomplete' ||
        ev.type === 'response.failed'
      )
        final = ev.response;
    }
    if (!final) throw new Error('OpenAI stream ended without a response');
    return final;
  }

  async function call(
    params: ResponseCreateParamsNonStreaming,
    meta: CallMeta,
    signal?: AbortSignal,
    live?: StreamSink,
  ) {
    const resp = live
      ? await streamed(params, live, signal)
      : await client.responses.create(params, signal ? { signal } : undefined);
    const entry = usageOf(resp, model);
    await emitUsage(sink, meta, entry);
    const refusal = refusalOf(resp);
    if (refusal !== null) throw new AiRefusalError(refusal || 'The model declined this request.');
    if (resp.error) throw new Error(`OpenAI response error: ${resp.error.message}`);
    return { resp, entry };
  }

  return {
    name: 'openai',
    model,

    async chat(req: ChatRequest, metaIn?: Partial<CallMeta>): Promise<ChatResult> {
      const meta = resolveMeta(metaIn, req.purpose, newId);
      const tools = req.tools ?? [];
      assertToolSpecs(tools);
      const choice = tools.length ? (req.toolChoice ?? 'auto') : 'none';
      const params = baseParams(
        req.system,
        req.effort ?? DEFAULT_EFFORT[meta.purpose],
        req.maxOutputTokens,
        meta.purpose,
      );

      const originals = new Map<string, { original: JsonSchema; strict: boolean }>();
      if (tools.length) {
        params.tools = tools.map((t): FunctionTool => {
          const strict = toProviderSchema(t.input, 'openai-strict');
          const useStrict = strict.strictCompatible;
          const schema = useStrict ? strict.schema : toProviderSchema(t.input, 'openai-loose').schema;
          originals.set(t.name, { original: strict.original, strict: useStrict });
          return {
            type: 'function',
            name: t.name,
            description: t.description,
            parameters: schema,
            strict: useStrict,
          };
        });
        params.tool_choice = choice;
        // Parallel calls are allowed; we still execute them in order (DB writes stay ordered).
        params.parallel_tool_calls = true;
      }

      const input: ResponseInputItem[] = req.messages.map(toOpenAIMessage);
      const maxSteps = req.maxSteps ?? 8;
      let report = emptyReport(model);
      const records: ToolCallRecord[] = [];
      const pending: NeedsConfirmation[] = [];
      let lastText = '';
      let finish: ChatResult['finish'] = 'max_steps';
      let nudged = false;

      for (let step = 0; step < maxSteps; step++) {
        if (choice === 'required' && records.length > 0) params.tool_choice = 'auto';
        const { resp, entry } = await call(
          { ...params, input },
          meta,
          req.signal,
          streamSink(req.onStream, step),
        );
        report = addToReport(report, entry);
        input.push(...(resp.output as unknown as ResponseInputItem[]));
        const text = textOf(resp);
        if (text) lastText = text;

        const calls = resp.output.filter((o) => o.type === 'function_call');
        if (calls.length === 0) {
          if (choice === 'required' && records.length === 0 && !nudged) {
            nudged = true;
            input.push({ role: 'user', content: REQUIRED_TOOL_NUDGE });
            continue;
          }
          finish = isTruncated(resp) ? 'max_tokens' : 'end';
          break;
        }

        for (const fc of calls) {
          if (fc.type !== 'function_call') continue;
          let outcome: ToolOutcome;
          let parsedInput: unknown = undefined;
          const parsed = parseJsonLoose(fc.arguments || '{}');
          if (!parsed.ok) {
            outcome = {
              content: JSON.stringify({ error: `Arguments were not valid JSON: ${parsed.error}` }),
              isError: true,
            };
          } else {
            const info = originals.get(fc.name);
            parsedInput = info?.strict ? stripOptionalNulls(info.original, parsed.value) : parsed.value;
            const callRec = { id: fc.call_id, name: fc.name, input: parsedInput };
            outcome = req.onToolCall
              ? await safeHandle(() => req.onToolCall!(callRec))
              : { content: JSON.stringify({ error: 'No tool executor configured.' }), isError: true };
          }
          records.push({ call: { id: fc.call_id, name: fc.name, input: parsedInput }, outcome });
          if (outcome.needsConfirmation) pending.push(outcome.needsConfirmation);
          input.push({ type: 'function_call_output', call_id: fc.call_id, output: outcome.content });
        }
      }

      return { text: lastText, toolCalls: records, pendingConfirmations: pending, usage: report, finish };
    },

    async structured<T extends z.ZodType>(
      req: StructuredRequest<T>,
      metaIn?: Partial<CallMeta>,
    ): Promise<StructuredResult<z.infer<T>>> {
      const meta = resolveMeta(metaIn, req.purpose, newId);
      const conv = toProviderSchema(req.schema, 'openai-strict');
      const schema = conv.strictCompatible
        ? conv.schema
        : toProviderSchema(req.schema, 'openai-loose').schema;
      const params = baseParams(
        req.system,
        req.effort ?? DEFAULT_EFFORT[meta.purpose],
        req.maxOutputTokens,
        meta.purpose,
      );
      params.text = {
        format: {
          type: 'json_schema',
          name: sanitizeName(req.schemaName ?? 'output'),
          schema,
          strict: conv.strictCompatible,
        },
      };
      const input: ResponseInputItem[] = [{ role: 'user', content: toOpenAIContent(req.input) }];
      const attempts = 1 + (req.repairAttempts ?? 1);
      let report = emptyReport(model);
      let lastIssues = '';
      let lastRaw = '';

      for (let attempt = 0; attempt < attempts; attempt++) {
        const { resp, entry } = await call({ ...params, input }, meta, req.signal);
        report = addToReport(report, entry);
        if (isTruncated(resp)) throw new OutputTruncatedError();
        lastRaw = textOf(resp);
        const parsed = parseJsonLoose(lastRaw);
        if (parsed.ok) {
          const value = conv.strictCompatible
            ? stripOptionalNulls(conv.original, parsed.value)
            : parsed.value;
          const result = req.schema.safeParse(value);
          if (result.success)
            return { value: result.data as z.infer<T>, usage: report, repaired: attempt > 0 };
          lastIssues = formatIssues(result.error);
        } else {
          lastIssues = parsed.error;
        }
        input.push(...(resp.output as unknown as ResponseInputItem[]));
        input.push({ role: 'user', content: repairInstruction(lastIssues) });
      }
      throw new StructuredOutputError(lastIssues, lastRaw);
    },
  };
}

async function safeHandle(fn: () => Promise<ToolOutcome>): Promise<ToolOutcome> {
  try {
    return await fn();
  } catch (e) {
    return { content: JSON.stringify({ error: (e as Error).message || 'Tool failed' }), isError: true };
  }
}

function sanitizeName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'output';
}

function textOf(resp: Response): string {
  const parts: string[] = [];
  for (const item of resp.output) {
    if (item.type !== 'message') continue;
    for (const c of item.content) if (c.type === 'output_text') parts.push(c.text);
  }
  return parts.join('').trim();
}

function refusalOf(resp: Response): string | null {
  for (const item of resp.output) {
    if (item.type !== 'message') continue;
    for (const c of item.content) if (c.type === 'refusal') return c.refusal;
  }
  return null;
}

function isTruncated(resp: Response): boolean {
  return resp.status === 'incomplete' && resp.incomplete_details?.reason === 'max_output_tokens';
}

function usageOf(resp: Response, fallbackModel: string): UsageEntry {
  const u = resp.usage;
  return {
    model: resp.model || fallbackModel,
    input_tokens: u?.input_tokens ?? 0,
    output_tokens: u?.output_tokens ?? 0,
    cached_input_tokens: u?.input_tokens_details?.cached_tokens ?? 0,
    cache_write_tokens: u?.input_tokens_details?.cache_write_tokens ?? 0,
  };
}

function toOpenAIContent(input: string | ContentPart[]): string | ResponseInputMessageContentList {
  if (typeof input === 'string') return input;
  return input.map((p) => {
    assertImage(p);
    return p.type === 'text'
      ? { type: 'input_text' as const, text: p.text }
      : {
          type: 'input_image' as const,
          image_url: `data:${p.mediaType};base64,${p.data}`,
          detail: 'auto' as const,
        };
  });
}

function toOpenAIMessage(m: ChatMessage): ResponseInputItem {
  return m.role === 'user'
    ? { role: 'user', content: toOpenAIContent(m.content) }
    : { role: 'assistant', content: m.content };
}
