import { z } from 'zod';
import type { ContentPart, ImageMime } from '../types.js';
import { CORE_RULES } from './rules.js';

/** Project field: an enum of known names when available (enforced by structured output), else free text. */
function projectField(projectNames: string[]) {
  const desc = 'Exact project name from the context list, or null if unclear.';
  return projectNames.length > 0
    ? z
        .enum(projectNames as [string, ...string[]])
        .nullable()
        .describe(desc)
    : z.string().nullable().describe(desc);
}

const evidence = z.string().describe('The exact words from the input this item came from (short quote).');

export function makeInboxExtractionSchema(projectNames: string[] = []) {
  const project = projectField(projectNames);
  return z.object({
    tasks: z.array(
      z.object({
        title: z.string().describe('Short imperative title, e.g. "Fix Learning driver login".'),
        next_action: z.string().nullable().describe('The very next physical step, if stated or obvious.'),
        done_when: z.string().nullable().describe('Concrete finish condition, if stated.'),
        project,
        goal: z
          .string()
          .nullable()
          .describe('Goal id from the context if this clearly serves one, else null.'),
        estimate_min: z
          .number()
          .int()
          .min(5)
          .max(600)
          .nullable()
          .describe('Only if stated or clearly implied.'),
        priority: z.number().int().min(1).max(4).nullable().describe('1 = highest. Only if signalled.'),
        due_at: z.string().nullable().describe('ISO 8601 with offset, only if a deadline is stated.'),
        evidence,
      }),
    ),
    goals: z.array(
      z.object({
        title: z.string(),
        kind: z.enum(['binary', 'numeric']),
        target_value: z.number().nullable(),
        unit: z.string().nullable(),
        deadline: z.string().nullable().describe('YYYY-MM-DD or null.'),
        project,
        weekly_commit_minutes: z.number().int().nullable(),
        evidence,
      }),
    ),
    events: z.array(
      z.object({
        title: z.string(),
        start_at: z.string().describe('ISO 8601 with offset.'),
        end_at: z.string().nullable().describe('ISO 8601 with offset, or null if no end/duration given.'),
        project,
        kind: z
          .enum(['fixed', 'meeting', 'flexible'])
          .describe('meeting = with other people; fixed = cannot move.'),
        evidence,
      }),
    ),
    updates: z.array(
      z.object({
        target_type: z.enum(['goal', 'task']),
        target_id: z.string().nullable().describe('Id from the context if the item is listed there.'),
        target_title: z.string().describe('Title as written by the user.'),
        kind: z.enum(['progress', 'done', 'note']),
        value_delta: z.number().nullable().describe('For numeric goal progress, e.g. +3 applications.'),
        note: z.string().nullable(),
        evidence,
      }),
    ),
  });
}

export type InboxExtraction = z.infer<ReturnType<typeof makeInboxExtractionSchema>>;

export const INBOX_SYSTEM = `${CORE_RULES}

Task: turn one inbox capture (typed text, a voice transcript, and/or screenshots) into proposed items. The user reviews every item before anything is created.
- tasks: things the user needs to do. One task per distinct action. Do not split one action into steps.
- goals: only explicit outcomes with a horizon ("get 60 students by March"). Not tasks.
- events: things at a specific time (calls, meetings, classes, deadlines that block time).
- updates: progress or status on an existing goal/task ("sent 3 applications today", "finished the login fix"). Match to context ids when possible.
- Nothing actionable → return empty arrays. Never duplicate the same item across lists.
- Screenshots: extract only what is clearly readable (dates, names, requests). Ignore UI chrome.
- Every item must carry a short evidence quote from the input.`;

export interface InboxInput {
  /** Compact context text from the context builder. */
  context: string;
  text?: string | null;
  transcript?: string | null;
  images?: Array<{ mediaType: ImageMime; data: string }>;
  /** Already accepted items for this inbox item (titles), so reprocessing does not repeat them. */
  alreadyAccepted?: string[];
}

export function buildInboxInput(input: InboxInput): ContentPart[] {
  const parts: ContentPart[] = [{ type: 'text', text: input.context }];
  for (const img of input.images ?? [])
    parts.push({ type: 'image', mediaType: img.mediaType, data: img.data });
  const body: string[] = [];
  if (input.text?.trim()) body.push(`<typed_text>\n${input.text.trim()}\n</typed_text>`);
  if (input.transcript?.trim())
    body.push(`<voice_transcript>\n${input.transcript.trim()}\n</voice_transcript>`);
  if (input.images?.length) body.push(`(${input.images.length} screenshot(s) attached above)`);
  if (input.alreadyAccepted?.length) {
    body.push(
      `Already accepted from this capture (do not repeat): ${input.alreadyAccepted.map((t) => `"${t}"`).join(', ')}`,
    );
  }
  body.push('Extract the proposed items.');
  parts.push({ type: 'text', text: body.join('\n\n') });
  return parts;
}
