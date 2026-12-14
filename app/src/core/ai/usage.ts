import { AutoCapReachedError } from './errors.js';
import { priceFor } from './models.js';
import type { RequestMode, UsageEntry, UsageReport } from './types.js';

const PER_MILLION = 1_000_000;

/** Round to 6 decimals (micro-dollars) so logged values are stable. */
function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

/**
 * Estimated USD cost for one API call. `input_tokens` is the TOTAL input
 * (uncached + cache read + cache write). Returns null for unknown models.
 */
export function estimateCost(entry: UsageEntry): number | null {
  const p = priceFor(entry.model);
  if (!p) return null;
  const cached = Math.max(0, entry.cached_input_tokens);
  const written = Math.max(0, entry.cache_write_tokens);
  const uncached = Math.max(0, entry.input_tokens - cached - written);
  const cost =
    (uncached * p.input +
      cached * (p.cachedInput ?? p.input) +
      written * (p.cacheWrite ?? p.input) +
      entry.output_tokens * p.output) /
    PER_MILLION;
  return round6(cost);
}

/** Estimated USD for audio transcription by duration. Null when the model has no per-minute price. */
export function estimateAudioCost(model: string, seconds: number): number | null {
  const p = priceFor(model);
  if (!p?.perAudioMinute) return null;
  return round6((seconds / 60) * p.perAudioMinute);
}

export function emptyReport(model: string): UsageReport {
  return { input_tokens: 0, output_tokens: 0, model, calls: 0, est_cost_usd: 0 };
}

export function addToReport(report: UsageReport, entry: UsageEntry): UsageReport {
  const cost = estimateCost(entry);
  return {
    input_tokens: report.input_tokens + entry.input_tokens,
    output_tokens: report.output_tokens + entry.output_tokens,
    model: entry.model,
    calls: report.calls + 1,
    est_cost_usd: report.est_cost_usd === null || cost === null ? null : round6(report.est_cost_usd + cost),
  };
}

// ---------------------------------------------------------------------------
// Daily auto-request cap
// ---------------------------------------------------------------------------

export interface UsageGateDeps {
  /** Number of distinct automatic requests started today (local day). From `ai_usage`. */
  countAutoRequestsToday: () => number | Promise<number>;
  /** Current cap from settings (`ai.dailyAutoCap`, default 50). 0 disables auto processing. */
  getDailyCap: () => number | Promise<number>;
}

export const DEFAULT_DAILY_AUTO_CAP = 50;

export interface UsageGate {
  /** True when another automatic request may start today. */
  canAuto(): Promise<boolean>;
  /** Throws AutoCapReachedError for `auto` mode when the cap is reached; manual always passes. */
  assertAllowed(mode: RequestMode): Promise<void>;
  remainingAuto(): Promise<number>;
}

export function createUsageGate(deps: UsageGateDeps): UsageGate {
  async function cap(): Promise<number> {
    const c = await deps.getDailyCap();
    return Number.isFinite(c) && c >= 0 ? Math.floor(c) : DEFAULT_DAILY_AUTO_CAP;
  }
  async function remainingAuto(): Promise<number> {
    const [c, used] = await Promise.all([cap(), deps.countAutoRequestsToday()]);
    return Math.max(0, c - used);
  }
  return {
    remainingAuto,
    async canAuto() {
      return (await remainingAuto()) > 0;
    },
    async assertAllowed(mode) {
      if (mode === 'manual') return;
      if ((await remainingAuto()) <= 0) throw new AutoCapReachedError(await cap());
    },
  };
}

/**
 * Small in-memory counter for tests or for apps that do not want to query the DB.
 * Day boundaries come from the injected `dayKey` (e.g. yyyy-MM-dd in the user's timezone).
 */
export function createMemoryAutoCounter(dayKey: () => string): {
  record: (requestId: string) => void;
  count: () => number;
} {
  let day = dayKey();
  const ids = new Set<string>();
  const roll = () => {
    const d = dayKey();
    if (d !== day) {
      day = d;
      ids.clear();
    }
  };
  return {
    record(id) {
      roll();
      ids.add(id);
    },
    count() {
      roll();
      return ids.size;
    },
  };
}
