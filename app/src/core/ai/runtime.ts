/**
 * The app's AI service singleton (main process).
 *
 * `initAi({ db, bus })` is called once at boot by `ai.service.ts` (and lazily by the `inbox.process` worker,
 * which may run before services start). Commands use `getAi()`. Settings (provider, models, keys, cap) are
 * re-read on every request, so a provider switch or a new key applies without a restart (S3-01).
 *
 * Tests install fakes through `initAi({ ..., overrides })` or `deps.fetch`; nothing here ever reads a real key
 * in tests (the memory platform's secrets start empty).
 */
import { z } from 'zod';
import type { CommandBus } from '../bus/bus';
import { CommandError } from '../bus/types';
import type { Db } from '../db/client';
import { newId } from '../db/ids';
import {
  aiCommandsFromBus,
  aiRunCommandViaBus,
  aiSettingsFromApp,
  aiUsageLogger,
  countAutoRequestsToday,
} from './appAdapter';
import { appContextBuilder } from './appContext';
import type { ContextBuilder } from './context';
import { createAiProvider, type AiDeps, type AiSettings } from './factory';
import { CORE_RULES } from './prompts/rules';
import { createAiService, type AiService } from './service';
import type { ToolExecutor } from './tools/executor';
import type { NeedsConfirmation, RequestMode } from './types';

export interface PendingConfirmation {
  nc: NeedsConfirmation;
  executor: ToolExecutor;
  batchId: string;
  createdAt: number;
}

export interface CheckinProposal {
  id: string;
  checkinId: string | null;
  periodStart: string;
  periodEnd: string;
  answer: string;
  createdAt: number;
}

export interface AppAi {
  service: AiService;
  db: Db;
  bus: CommandBus;
  buildContext: ContextBuilder;
  settings(): AiSettings;
  /** One short sentence (≤ 160 chars) for a check-in, or null when nothing useful. */
  oneLine(input: string, mode: RequestMode): Promise<string | null>;
  /** Gated AI tool calls awaiting Apply / Discard (keyed by confirmation id). */
  confirmations: Map<string, PendingConfirmation>;
  /** Check-in interpretations awaiting the user's confirmation (keyed by proposal id). */
  checkinProposals: Map<string, CheckinProposal>;
}

export interface InitAiOptions {
  db: Db;
  bus: CommandBus;
  deps?: AiDeps;
  now?: () => Date;
  /** Test seams: replace the high-level service or the one-liner. */
  overrides?: Partial<Pick<AppAi, 'service' | 'oneLine'>>;
  /** E2E only (ANI_AI_MOCK): stand-in keys when none are stored, so scripted responses can be used. */
  fakeKeys?: boolean;
}

const ONE_LINE_SYSTEM = `${CORE_RULES}

Task: give the user one short, kind, specific line of feedback on the check-in answer below (max 20 words).
- Compare what was done with what was planned. Mention the plan match or the next step, not a judgement.
- If there is nothing useful to say, return feedback = null.`;

const oneLineSchema = z.object({ feedback: z.string().max(160).nullable() });

/** Max age of a pending confirmation or check-in proposal (they live in memory only). */
export const PENDING_TTL_MS = 6 * 3_600_000;

let current: AppAi | null = null;

export function initAi(o: InitAiOptions): AppAi {
  const now = o.now ?? (() => new Date());
  const logUsage = aiUsageLogger(o.db);
  const deps: AiDeps = { logUsage, now, ...o.deps };
  const settings = (): AiSettings => {
    const s = aiSettingsFromApp(o.db);
    if (!o.fakeKeys) return s;
    return { ...s, keys: { anthropic: s.keys.anthropic ?? 'mock', openai: s.keys.openai ?? 'mock' } };
  };
  const buildContext = appContextBuilder(o.db, now);
  const service =
    o.overrides?.service ??
    createAiService({
      getSettings: settings,
      deps,
      countAutoRequestsToday: () => countAutoRequestsToday(o.db, now()),
      buildContext,
      commands: () => aiCommandsFromBus(o.bus),
      runCommand: aiRunCommandViaBus(o.bus),
      // gated apply_schedule: attach the read-only propose_schedule diff to the preview card
      preview: async (name, input) => {
        if (name !== 'apply_schedule' || !o.bus.has('propose_schedule')) return undefined;
        const res = await o.bus.runRaw('propose_schedule', input, { actor: 'ai' });
        return res.ok ? res.data : undefined;
      },
      newId: () => newId(),
    });

  const oneLine =
    o.overrides?.oneLine ??
    (async (input: string, mode: RequestMode) => {
      await service.gate.assertAllowed(mode);
      const provider = createAiProvider(settings(), deps);
      const res = await provider.structured(
        {
          system: ONE_LINE_SYSTEM,
          input,
          schema: oneLineSchema,
          schemaName: 'checkin_feedback',
          purpose: 'checkin_interpretation',
          maxOutputTokens: 200,
        },
        { purpose: 'checkin_interpretation', mode, requestId: newId() },
      );
      const line = res.value.feedback?.trim();
      return line ? line : null;
    });

  current = {
    service,
    db: o.db,
    bus: o.bus,
    buildContext,
    settings,
    oneLine,
    confirmations: new Map(),
    checkinProposals: new Map(),
  };
  return current;
}

/** The singleton, or `unavailable` when the AI service has not started yet. */
export function getAi(): AppAi {
  if (!current) throw new CommandError('unavailable', 'The AI service is not running yet');
  return current;
}

/** The singleton when it exists for this bus, otherwise a new one (job workers run before services start). */
export function ensureAi(o: { db: Db; bus: CommandBus }): AppAi {
  if (current && current.bus === o.bus) return current;
  return initAi(o);
}

export function resetAi(): void {
  current = null;
}

/** Drop expired in-memory confirmations / proposals. */
export function pruneExpired(ai: AppAi, nowMs = Date.now()): void {
  for (const [k, v] of ai.confirmations) if (nowMs - v.createdAt > PENDING_TTL_MS) ai.confirmations.delete(k);
  for (const [k, v] of ai.checkinProposals)
    if (nowMs - v.createdAt > PENDING_TTL_MS) ai.checkinProposals.delete(k);
}
