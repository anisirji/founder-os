import { and, gte, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { aiUsage } from '../../db/schema';
import { localDateOf, localDayRange, startOfLocalDay } from '../../logic/time';
import { getPreference } from '../../preferences/read';

const totals = z.object({
  calls: z.number().int(),
  requests: z.number().int(),
  autoRequests: z.number().int(),
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  costUsd: z.number(),
  /** some calls used a model without a known price */
  costIncomplete: z.boolean(),
});

/** Settings → AI: calls, tokens and estimated cost today and this month (local days, `work.timezone`). */
const command = defineCommand({
  name: 'get_ai_usage',
  description: 'AI usage (calls, tokens, estimated cost) for today and this month.',
  input: z.object({}),
  output: z.object({ today: totals, month: totals, cap: z.number().int(), autoRemaining: z.number().int() }),
  mutates: false,
  exposeToAi: true,
  exposeToMcp: false,
  run(ctx) {
    const tz = getPreference(ctx.db, 'work.timezone');
    const today = localDateOf(ctx.nowIso, tz);
    const dayStart = localDayRange(today, tz).start_at;
    const monthStart = startOfLocalDay(`${today.slice(0, 8)}01`, tz);
    const rows = ctx.db
      .select()
      .from(aiUsage)
      .where(and(isNull(aiUsage.deletedAt), gte(aiUsage.at, monthStart)))
      .all();
    const sum = (rs: typeof rows) => ({
      calls: rs.length,
      requests: new Set(rs.map((r) => r.requestId ?? r.id)).size,
      autoRequests: new Set(rs.filter((r) => r.mode === 'auto').map((r) => r.requestId ?? r.id)).size,
      inputTokens: rs.reduce((a, r) => a + r.inputTokens, 0),
      outputTokens: rs.reduce((a, r) => a + r.outputTokens, 0),
      costUsd: Math.round(rs.reduce((a, r) => a + (r.estCostUsd ?? 0), 0) * 1e6) / 1e6,
      costIncomplete: rs.some((r) => r.estCostUsd === null),
    });
    const t = sum(rows.filter((r) => r.at >= dayStart));
    const cap = getPreference(ctx.db, 'ai.daily_auto_cap');
    return { today: t, month: sum(rows), cap, autoRemaining: Math.max(0, cap - t.autoRequests) };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_ai_usage: typeof command;
  }
}
