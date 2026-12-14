import { z } from 'zod';
import { BANNED_WORDS, CORE_RULES } from './rules.js';

/**
 * Computed metrics handed to the narrator. Code computes every number (SPEC §9); the model only
 * explains them. Each fact carries an evidence id that the UI can link to a record.
 */
export interface ReviewEvidence {
  /** e.g. "act_01JF…", "blk_…", "chk_…", "metric:plan_match" */
  id: string;
  /** Short human description: "Recorded 2h10m on Client work vs 1h planned (Tue)". */
  fact: string;
}

export interface ReviewMetricsInput {
  period: 'day' | 'week';
  start: string;
  end: string;
  /** Headline metrics, already computed: plan_match, coverage, career_share, untracked_min, ... */
  metrics: Record<string, number | string | null>;
  evidence: ReviewEvidence[];
}

const SENTENCE_MAX = 280;

export function makeReviewSchema(evidenceIds: string[], allowedCommands: string[] = []) {
  const ids = new Set(evidenceIds);
  const sentence = z.object({
    text: z.string().max(SENTENCE_MAX).describe('One sentence.'),
    evidence_ids: z
      .array(z.string())
      .min(1)
      .describe('Ids from the evidence list that support this sentence.'),
  });
  const action = z
    .object({
      command: allowedCommands.length ? z.enum(allowedCommands as [string, ...string[]]) : z.string(),
      input_json: z.string().describe('JSON object string with the command input.'),
    })
    .nullable()
    .describe('A command the Apply button can run, or null if the suggestion is not a single command.');

  return z
    .object({
      summary: z.array(sentence).min(1).max(5).describe('At most 5 sentences.'),
      suggestion: z
        .object({
          text: z.string().max(SENTENCE_MAX).describe('Exactly one concrete change for the next day/week.'),
          evidence_ids: z.array(z.string()).min(1),
          action,
        })
        .describe('Exactly one suggestion.'),
    })
    .superRefine((v, ctx) => {
      const check = (list: string[], path: (string | number)[]) =>
        list.forEach((id, i) => {
          if (!ids.has(id))
            ctx.addIssue({ code: 'custom', path: [...path, i], message: `unknown evidence id "${id}"` });
        });
      v.summary.forEach((s, i) => {
        check(s.evidence_ids, ['summary', i, 'evidence_ids']);
        if (BANNED_WORDS.test(s.text)) {
          ctx.addIssue({
            code: 'custom',
            path: ['summary', i, 'text'],
            message: 'do not say "productive"; say "plan match"',
          });
        }
      });
      check(v.suggestion.evidence_ids, ['suggestion', 'evidence_ids']);
      if (BANNED_WORDS.test(v.suggestion.text)) {
        ctx.addIssue({
          code: 'custom',
          path: ['suggestion', 'text'],
          message: 'do not say "productive"; say "plan match"',
        });
      }
      const a = v.suggestion.action;
      if (a) {
        try {
          const parsed: unknown = JSON.parse(a.input_json);
          if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
            throw new Error('not an object');
        } catch {
          ctx.addIssue({
            code: 'custom',
            path: ['suggestion', 'action', 'input_json'],
            message: 'must be a JSON object string',
          });
        }
      }
    });
}

export type ReviewNarration = z.infer<ReturnType<typeof makeReviewSchema>>;

export const REVIEW_SYSTEM = `${CORE_RULES}

Task: write the daily or weekly review over metrics that code already computed.
- At most 5 sentences in summary. One idea per sentence. Lead with the biggest gap between plan and recorded time.
- Every sentence cites the evidence ids it relies on. Use only the given evidence; never add numbers that are not in it.
- Mention untracked time if it is material; never hide it.
- Then exactly one suggestion: a single concrete change (move, shorten, protect or add one block or habit). If it maps to one command, fill action; else action = null.
- Neutral tone. No praise, no blame.`;

export function buildReviewInput(m: ReviewMetricsInput): string {
  const metrics = Object.entries(m.metrics)
    .map(([k, v]) => `  ${k}: ${v === null ? 'n/a' : v}`)
    .join('\n');
  const ev = m.evidence.map((e) => `  [${e.id}] ${e.fact}`).join('\n');
  return `<review period="${m.period}" start="${m.start}" end="${m.end}">\n<metrics>\n${metrics}\n</metrics>\n<evidence>\n${ev}\n</evidence>\n</review>\n\nWrite the review.`;
}
