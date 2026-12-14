import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { upsertFtsDoc } from '../../db/fts';
import { reviews } from '../../db/schema';
import { addLocalDays } from '../../logic';
import { getPreference } from '../../preferences/read';
import { timeReport } from '../../reports/compute';
import { loadReportData } from '../../reports/data';
import { encodeEvidence, periodRange, readStoredReview } from '../../reports/review';
import { evidenceRef, localDate, storedReview, suggestion } from './schemas';

/**
 * Stores the AI narration of a review (S4-16): a `reviews` row with the deterministic metrics (recomputed here,
 * never taken from the caller, so regenerating never changes them), the narration text (≤ 5 claims) and the
 * evidence refs. One row per period + start; saving again replaces the text.
 */
const command = defineCommand({
  name: 'save_review',
  description:
    'Store the written review (at most 5 evidence-linked claims and one suggestion) for a day or week.',
  input: z.object({
    period: z.enum(['day', 'week']),
    start: localDate,
    claims: z
      .array(
        z.object({ text: z.string().trim().min(1).max(400), evidence: z.array(evidenceRef).default([]) }),
      )
      .max(5, 'At most 5 sentences'),
    suggestion: suggestion.nullable().default(null),
    model: z.string().nullable().default(null),
  }),
  output: storedReview,
  mutates: true,
  exposeToAi: false,
  run(ctx, input) {
    const tz = getPreference(ctx.db, 'work.timezone');
    const careerTarget = getPreference(ctx.db, 'allocation.career_target');
    const end = input.period === 'day' ? input.start : addLocalDays(input.start, 6);
    const data = loadReportData(ctx.db, periodRange(input.period, input.start, tz), { history: false });
    const values = timeReport(data, { period: input.period, start: input.start, tz, careerTarget }).metrics;
    const aiText = input.claims.map((c) => c.text.replace(/\s*\n\s*/g, ' ')).join('\n') || null;
    const patch = {
      metrics: { values, suggestion: input.suggestion, model: input.model },
      aiText,
      evidenceRefs: encodeEvidence(input.claims),
    };
    const existing = ctx.db
      .select()
      .from(reviews)
      .where(and(eq(reviews.period, input.period), eq(reviews.start, input.start), isNull(reviews.deletedAt)))
      .get();
    const row = existing
      ? ctx.update(reviews, existing.id, patch)
      : ctx.insert(reviews, { period: input.period, start: input.start, end, ...patch });
    upsertFtsDoc(ctx.db, 'review', row.id, aiText ?? '');
    return readStoredReview(ctx.db, input.period, input.start)!;
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    save_review: typeof command;
  }
}
