import type { ContextBuilder, ContextSection } from './context.js';
import { createAiProvider, createTranscriberFromSettings, type AiDeps, type AiSettings } from './factory.js';
import { CHAT_SYSTEM, withContext } from './prompts/chat.js';
import {
  CHECKIN_SYSTEM,
  buildCheckinInput,
  makeCheckinSchema,
  type CheckinInterpretation,
  type CheckinPeriod,
} from './prompts/checkin.js';
import {
  INBOX_SYSTEM,
  buildInboxInput,
  makeInboxExtractionSchema,
  type InboxExtraction,
  type InboxInput,
} from './prompts/inbox.js';
import { PLAN_DAY_SYSTEM, PLAN_DAY_TOOLS, buildPlanDayMessage } from './prompts/plan.js';
import {
  REVIEW_SYSTEM,
  buildReviewInput,
  makeReviewSchema,
  type ReviewMetricsInput,
  type ReviewNarration,
} from './prompts/review.js';
import { defaultId } from './providers/shared.js';
import { buildToolSpecs, type CommandDef } from './tools/commands.js';
import { createToolExecutor, type RunCommand, type ToolExecutor } from './tools/executor.js';
import type { TranscribeInput, TranscribeResult } from './transcribe.js';
import type {
  CallMeta,
  ChatMessage,
  ChatRequest,
  ChatResult,
  RequestMode,
  StructuredResult,
} from './types.js';
import { DEFAULT_DAILY_AUTO_CAP, createUsageGate, type UsageGate } from './usage.js';

export interface AiServiceOptions {
  /** Read fresh on every request so key/provider changes apply immediately. */
  getSettings: () => AiSettings | Promise<AiSettings>;
  deps?: AiDeps;
  /** Distinct `auto` request_ids logged today (local day). */
  countAutoRequestsToday: () => number | Promise<number>;
  buildContext: ContextBuilder;
  commands: () => Iterable<CommandDef>;
  runCommand: RunCommand;
  /** Optional dry-run for gated commands (attach a diff to the preview). */
  preview?: (name: string, input: unknown) => Promise<unknown>;
  newId?: () => string;
}

export interface ToolTurnResult extends ChatResult {
  batchId: string;
  /** Approve/discard previews produced in this turn. */
  executor: ToolExecutor;
}

export interface AiService {
  gate: UsageGate;
  extractInbox(
    input: Omit<InboxInput, 'context'>,
    mode: RequestMode,
  ): Promise<StructuredResult<InboxExtraction>>;
  interpretCheckin(
    args: { period: CheckinPeriod; planned: string; recordedSummary?: string; answer: string },
    mode: RequestMode,
  ): Promise<StructuredResult<CheckinInterpretation>>;
  planDay(
    instruction: string | undefined,
    mode?: RequestMode,
    opts?: Pick<ChatRequest, 'onStream'>,
  ): Promise<ToolTurnResult>;
  narrateReview(
    metrics: ReviewMetricsInput,
    opts?: { allowedCommands?: string[]; mode?: RequestMode },
  ): Promise<StructuredResult<ReviewNarration>>;
  /** Chat panel turn. `history` excludes the new message. `onStream` streams the model turns (same result). */
  chat(
    history: ChatMessage[],
    userText: string,
    opts?: { readOnly?: boolean } & Pick<ChatRequest, 'onStream'>,
  ): Promise<ToolTurnResult>;
  transcribe(input: TranscribeInput, mode: RequestMode): Promise<TranscribeResult>;
}

export function createAiService(o: AiServiceOptions): AiService {
  const newId = o.newId ?? defaultId;
  const deps = o.deps ?? {};
  const gate = createUsageGate({
    countAutoRequestsToday: o.countAutoRequestsToday,
    getDailyCap: async () => (await o.getSettings()).dailyAutoCap ?? DEFAULT_DAILY_AUTO_CAP,
  });

  async function start(purpose: CallMeta['purpose'], mode: RequestMode) {
    await gate.assertAllowed(mode);
    const settings = await o.getSettings();
    return { settings, meta: { purpose, mode, requestId: newId() } satisfies CallMeta };
  }

  async function toolTurn(
    purpose: CallMeta['purpose'],
    mode: RequestMode,
    system: string,
    messages: ChatMessage[],
    toolNames: readonly string[] | undefined,
    toolChoice: 'auto' | 'required',
    opts: { readOnly?: boolean } & Pick<ChatRequest, 'onStream'> = {},
  ): Promise<ToolTurnResult> {
    const { settings, meta } = await start(purpose, mode);
    const provider = createAiProvider(settings, deps);
    const commands = [...o.commands()];
    const batchId = newId();
    const executor = createToolExecutor({
      commands,
      runCommand: o.runCommand,
      batchId,
      newId,
      ...(o.preview ? { preview: o.preview } : {}),
    });
    const tools = buildToolSpecs(commands, {
      ...(toolNames ? { include: [...toolNames] } : {}),
      readOnly: opts.readOnly ?? false,
    });
    const res = await provider.chat(
      {
        system,
        messages,
        tools,
        toolChoice,
        onToolCall: executor.handle,
        purpose,
        ...(opts.onStream ? { onStream: opts.onStream } : {}),
      },
      meta,
    );
    return { ...res, batchId, executor };
  }

  return {
    gate,

    async extractInbox(input, mode) {
      const { settings, meta } = await start(input.images?.length ? 'vision' : 'inbox_extraction', mode);
      const ctx = await o.buildContext({ sections: ['projects', 'goals', 'plan'] });
      const provider = createAiProvider(settings, deps);
      return provider.structured(
        {
          system: INBOX_SYSTEM,
          input: buildInboxInput({ ...input, context: ctx.text }),
          schema: makeInboxExtractionSchema(ctx.projectNames),
          schemaName: 'inbox_extraction',
        },
        meta,
      );
    },

    async interpretCheckin(args, mode) {
      const { settings, meta } = await start('checkin_interpretation', mode);
      const ctx = await o.buildContext({ sections: ['projects', 'plan', 'session'] });
      const provider = createAiProvider(settings, deps);
      return provider.structured(
        {
          system: CHECKIN_SYSTEM,
          input: buildCheckinInput({ ...args, context: ctx.text }),
          schema: makeCheckinSchema(args.period, ctx.projectNames),
          schemaName: 'checkin_interpretation',
        },
        meta,
      );
    },

    async planDay(instruction, mode = 'manual', opts = {}) {
      const ctx = await o.buildContext();
      return toolTurn(
        'plan_day',
        mode,
        PLAN_DAY_SYSTEM,
        [{ role: 'user', content: buildPlanDayMessage(ctx.text, instruction) }],
        PLAN_DAY_TOOLS,
        'required',
        opts,
      );
    },

    async narrateReview(metrics, opts = {}) {
      const { settings, meta } = await start('review', opts.mode ?? 'auto');
      const provider = createAiProvider(settings, deps);
      return provider.structured(
        {
          system: REVIEW_SYSTEM,
          input: buildReviewInput(metrics),
          schema: makeReviewSchema(
            metrics.evidence.map((e) => e.id),
            opts.allowedCommands ?? [],
          ),
          schemaName: 'review',
        },
        meta,
      );
    },

    async chat(history, userText, opts = {}) {
      const sections: ContextSection[] = ['projects', 'preferences', 'goals', 'plan', 'session'];
      const ctx = await o.buildContext({ sections });
      const messages: ChatMessage[] = [
        ...history,
        { role: 'user', content: withContext(ctx.text, userText) },
      ];
      return toolTurn('chat', 'manual', CHAT_SYSTEM, messages, undefined, 'auto', opts);
    },

    async transcribe(input, mode) {
      const { settings, meta } = await start('transcription', mode);
      // Project names as vocabulary unless the caller passed its own keywords.
      const keywords = input.keywords ?? (await o.buildContext({ sections: ['projects'] })).projectNames;
      return createTranscriberFromSettings(settings, deps)({ ...input, keywords }, meta);
    },
  };
}
