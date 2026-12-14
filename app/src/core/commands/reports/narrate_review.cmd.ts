import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { projects } from '../../db/schema';
import { AiError } from '../../ai/errors';
import { getPreference } from '../../preferences/read';
import { goalRows, timeReport } from '../../reports/compute';
import { loadReportData } from '../../reports/data';
import { NARRATION_COMMANDS, buildNarrationInput, mapNarration, narrate } from '../../reports/narration';
import { periodRange, weekStartOf } from '../../reports/review';
import { evidenceRef, localDate, suggestion } from './schemas';

/**
 * AI narration of a day/week review (manual request: the owner pressed "Write summary"). Returns ≤ 5 claims with
 * evidence refs and an optional suggestion; the UI stores them with save_review. Needs an AI key.
 */
const command = defineCommand({
  name: 'narrate_review',
  description: 'Write the AI summary of a day or week review from the computed numbers.',
  input: z.object({ period: z.enum(['day', 'week']), start: localDate }),
  output: z.object({
    claims: z.array(z.object({ text: z.string(), evidence: z.array(evidenceRef) })),
    suggestion: suggestion.nullable(),
    model: z.string().nullable(),
  }),
  mutates: false,
  exposeToAi: false,
  async run(ctx, input) {
    const tz = getPreference(ctx.db, 'work.timezone');
    const careerTarget = getPreference(ctx.db, 'allocation.career_target');
    const start = input.period === 'week' ? weekStartOf(input.start) : input.start;
    const data = loadReportData(ctx.db, periodRange(input.period, start, tz), { history: false });
    const report = timeReport(data, { period: input.period, start, tz, careerTarget });
    const goals = goalRows(data, periodRange('week', weekStartOf(start), tz), tz);
    const names = new Map(
      ctx.db
        .select()
        .from(projects)
        .all()
        .map((p) => [p.id, p.name]),
    );
    const facts = buildNarrationInput(report, goals, (id) =>
      id ? (names.get(id) ?? 'another project') : 'unassigned',
    );
    try {
      const n = await narrate(ctx.db, facts, NARRATION_COMMANDS);
      const models = getPreference(ctx.db, 'ai.models');
      const provider = getPreference(ctx.db, 'ai.provider');
      return {
        ...mapNarration(n),
        model: provider === 'anthropic' ? models.anthropic.main : models.openai.main,
      };
    } catch (e) {
      if (e instanceof AiError) throw new CommandError(e.code, e.message);
      throw new CommandError('ai_error', (e as Error).message);
    }
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    narrate_review: typeof command;
  }
}
