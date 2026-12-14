/**
 * Thin adapter between the AI module (this folder, moved unchanged from worktree/ai) and the app.
 *
 * The module keeps its own small contracts (`CommandDef`, `RunCommand`, `AiSettings`, `UsageRecord` in
 * snake_case). These helpers map the app's command bus, preferences, secrets and `ai_usage` table onto them.
 * Nothing here starts a service; the inbox/AI domain wires `createAiService(...)` with these pieces.
 *
 *   const ai = createAiService({
 *     getSettings: () => aiSettingsFromApp(db),
 *     deps: { logUsage: aiUsageLogger(db) },
 *     countAutoRequestsToday: () => countAutoRequestsToday(db),
 *     commands: () => aiCommandsFromBus(bus),
 *     runCommand: aiRunCommandViaBus(bus),
 *     buildContext: createContextBuilder({ ...fetchers }),
 *   });
 */
import { and, countDistinct, eq, gte } from 'drizzle-orm';
import type { CommandBus } from '../bus/bus';
import type { Db } from '../db/client';
import { newId } from '../db/ids';
import { aiUsage } from '../db/schema';
import { localDateOf, localDayRange } from '../logic/time';
import { getPlatform } from '../platform';
import { getPreference } from '../preferences/read';
import type { AiSettings } from './factory';
import type { CommandDef } from './tools/commands';
import type { RunCommand } from './tools/executor';
import type { LogUsage } from './types';

/** Secret names (CONVENTIONS §7) holding the provider keys. */
export const AI_SECRET_NAMES = { anthropic: 'anthropic.api_key', openai: 'openai.api_key' } as const;

/**
 * `AiSettings` from the app's preferences (`ai.provider`, `ai.models`, `ai.daily_auto_cap`) and the
 * safeStorage secrets. Call it per request (the module re-reads settings on every call).
 * Preference shape `{ anthropic: { main }, openai: { main, transcribe } }` → module shape
 * `{ anthropic, openai, transcribe }`.
 */
export function aiSettingsFromApp(db: Db): AiSettings {
  const models = getPreference(db, 'ai.models');
  const secrets = getPlatform().secrets;
  return {
    provider: getPreference(db, 'ai.provider'),
    keys: {
      anthropic: secrets.get(AI_SECRET_NAMES.anthropic),
      openai: secrets.get(AI_SECRET_NAMES.openai),
    },
    models: {
      anthropic: models.anthropic.main,
      openai: models.openai.main,
      transcribe: models.openai.transcribe,
    },
    dailyAutoCap: getPreference(db, 'ai.daily_auto_cap'),
  };
}

/**
 * The app's registered commands as the module's `CommandDef`s. App commands already satisfy the
 * structural contract (name, description, Zod `input`, mutates, confirm, exposeToAi), so this only
 * enumerates the registry. `exposeToAi: false` and NEVER_AI_COMMANDS are filtered by the module.
 */
export function aiCommandsFromBus(bus: CommandBus): CommandDef[] {
  return bus
    .list()
    .map((info) => bus.get(info.name))
    .filter((c): c is NonNullable<typeof c> => !!c);
}

/**
 * `RunCommand` for the tool executor → `bus.runRaw`.
 * - Keeps the executor's `batchId`, so one AI turn is one undo step (bus `RunOptions.batchId`).
 * - Passes `confirmed: true`: the executor itself gates every `confirm: 'always' | 'ai_only'` command
 *   (it returns `needs_confirmation` and only runs it from `approve()` after the user clicked Apply), so
 *   a call that reaches the bus has already been confirmed. Use this adapter only with the executor.
 */
export function aiRunCommandViaBus(bus: CommandBus): RunCommand {
  return (name, input, ctx) =>
    bus.runRaw(name, input, { actor: ctx.actor, batchId: ctx.batchId, confirmed: true });
}

/** `LogUsage` → one `ai_usage` row (an infrastructure table written directly, CONVENTIONS §1). */
export function aiUsageLogger(db: Db): LogUsage {
  return (r) => {
    const ts = new Date().toISOString();
    db.insert(aiUsage)
      .values({
        id: newId(),
        createdAt: ts,
        updatedAt: ts,
        at: r.at,
        purpose: r.purpose,
        mode: r.mode,
        requestId: r.request_id,
        provider: r.provider,
        model: r.model,
        inputTokens: r.input_tokens,
        cachedInputTokens: r.cached_input_tokens,
        outputTokens: r.output_tokens,
        audioSeconds: r.audio_seconds ?? null,
        estCostUsd: r.est_cost_usd,
      })
      .run();
  };
}

/** Distinct `auto` request ids since local midnight in `work.timezone` (the daily auto cap counter). */
export function countAutoRequestsToday(db: Db, now: Date = new Date()): number {
  const tz = getPreference(db, 'work.timezone');
  const { start_at } = localDayRange(localDateOf(now.toISOString(), tz), tz);
  return (
    db
      .select({ n: countDistinct(aiUsage.requestId) })
      .from(aiUsage)
      .where(and(eq(aiUsage.mode, 'auto'), gte(aiUsage.at, start_at)))
      .get()?.n ?? 0
  );
}
