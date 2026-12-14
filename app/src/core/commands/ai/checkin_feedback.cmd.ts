import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { classifyError } from '../../ai/errors';
import { getAi } from '../../ai/runtime';
import { checkins } from '../../db/schema';
import { plannedText } from './checkin_context';

/**
 * Optional one-line AI feedback on a check-in answer (DECISIONS §17). It is an automatic request, so it
 * respects the daily auto cap, and it NEVER fails the caller: no key, cap reached, offline or a bad answer
 * all return `feedback: null` with a reason. With a `checkinId` the line is stored through the tracking
 * domain's `set_checkin_feedback { checkinId, text }` (run by name, actor system). Run automatically on
 * `checkin:answered` by the AI service.
 */
const command = defineCommand({
  name: 'checkin_feedback',
  description: 'Optional one-line AI feedback for a check-in answer.',
  input: z.object({
    checkinId: z.string().optional(),
    /** default: the check-in's own answer text */
    answer: z.string().min(1).max(5000).optional(),
  }),
  output: z.object({
    feedback: z.string().nullable(),
    skipped: z.enum(['needs_key', 'cap_reached', 'error', 'unavailable', 'already', 'no_answer']).nullable(),
  }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  async run(ctx, input) {
    let ai;
    try {
      ai = getAi();
    } catch {
      return { feedback: null, skipped: 'unavailable' as const };
    }
    const c = input.checkinId
      ? ctx.db.select().from(checkins).where(eq(checkins.id, input.checkinId)).get()
      : undefined;
    if (c?.aiFeedback) return { feedback: c.aiFeedback, skipped: 'already' as const };
    const answer = (
      input.answer ?? [c?.rawText, c?.doingText ? `Doing now: ${c.doingText}` : ''].filter(Boolean).join('\n')
    ).trim();
    if (!answer) return { feedback: null, skipped: 'no_answer' as const };
    const planned = c ? plannedText(ctx.db, c.periodStart, c.periodEnd) : '';
    let feedback: string | null;
    try {
      feedback = await ai.oneLine(
        `<planned>\n${planned || '(nothing planned)'}\n</planned>\n<answer>\n${answer}\n</answer>`,
        'auto',
      );
    } catch (e) {
      const k = classifyError(e).kind;
      return {
        feedback: null,
        skipped:
          k === 'needs_key'
            ? ('needs_key' as const)
            : k === 'cap_reached'
              ? ('cap_reached' as const)
              : ('error' as const),
      };
    }
    if (feedback && c && !c.deletedAt && ai.bus.has('set_checkin_feedback'))
      await ai.bus.runRaw('set_checkin_feedback', { checkinId: c.id, text: feedback }, { actor: 'system' });
    return { feedback, skipped: null };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    checkin_feedback: typeof command;
  }
}
