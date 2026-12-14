import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { bytes } from '../../bus/zod';
import { getAi, pruneExpired } from '../../ai/runtime';
import { checkins } from '../../db/schema';
import { newId } from '../../db/ids';
import { existingTaskId, plannedText, projectIdByName, recordedSummary } from './checkin_context';
import { aiCommandCall, proposedInterval } from './shared';

/**
 * Ambiguous check-in answer (typed text or a voice reply) → proposed intervals for the period (structured
 * output, SPEC §6.2). NOTHING is written: the user reviews the intervals and confirms them with
 * `confirm_checkin_interpretation` (S3-16). Voice replies are transcribed with OpenAI first; without an
 * OpenAI key this fails with `needs_key` and the UI falls back to the text input (S3-17).
 * Tracking-domain contract: `{ checkinId, text, doingText?, nextIntent? }` (`answer` is an alias of `text`).
 * Check-ins saved with `needs_interpretation` can be sent here again by id.
 */
const command = defineCommand({
  name: 'interpret_checkin',
  description: 'Interpret a free-text or voice check-in answer into proposed time intervals (preview only).',
  input: z
    .object({
      checkinId: z.string().optional(),
      periodStart: z.iso.datetime({ offset: true }).optional(),
      periodEnd: z.iso.datetime({ offset: true }).optional(),
      text: z.string().max(5000).optional(),
      answer: z.string().max(5000).optional(),
      /** "What are you doing?" */
      doingText: z.string().max(1000).optional(),
      /** "What next?" — kept when the AI finds none */
      nextIntent: z.string().max(300).optional(),
      audio: bytes().optional(),
      audioMime: z.string().max(100).optional(),
    })
    .refine((v) => !!(v.text ?? v.answer)?.trim() || !!v.doingText?.trim() || !!v.audio, {
      message: 'Give an answer or a voice reply',
      path: ['text'],
    })
    .refine((v) => !!v.checkinId || (!!v.periodStart && !!v.periodEnd), {
      message: 'Give a checkinId or periodStart and periodEnd',
      path: ['checkinId'],
    }),
  output: z.object({
    proposalId: z.string(),
    checkinId: z.string().nullable(),
    periodStart: z.string(),
    periodEnd: z.string(),
    answer: z.string(),
    transcribed: z.boolean(),
    intervals: z.array(proposedInterval.extend({ projectName: z.string().nullable() })),
    reason: z.string(),
    nextIntent: z.string().nullable(),
  }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  async run(ctx, input) {
    const ai = getAi();
    pruneExpired(ai);
    let start = input.periodStart;
    let end = input.periodEnd;
    if (input.checkinId) {
      const c = ctx.db.select().from(checkins).where(eq(checkins.id, input.checkinId)).get();
      if (!c || c.deletedAt) throw new CommandError('not_found', 'Check-in not found', 'checkinId');
      start = c.periodStart;
      end = c.periodEnd;
    }
    if (!start || !end || Date.parse(end) <= Date.parse(start))
      throw new CommandError('validation_error', 'The period must end after it starts', 'periodEnd');
    const period = { start: new Date(start).toISOString(), end: new Date(end).toISOString() };

    let answer = [
      (input.text ?? input.answer)?.trim(),
      input.doingText?.trim() ? `Doing now: ${input.doingText.trim()}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    let transcribed = false;
    if (input.audio) {
      const t = await aiCommandCall(() =>
        ai.service.transcribe({ source: input.audio!, mime: input.audioMime ?? 'audio/webm' }, 'manual'),
      );
      answer = [answer, t.text.trim()].filter(Boolean).join('\n');
      transcribed = true;
    }
    if (!answer) throw new CommandError('validation_error', 'The voice reply was empty', 'audio');

    const res = await aiCommandCall(() =>
      ai.service.interpretCheckin(
        {
          period,
          planned: plannedText(ctx.db, period.start, period.end),
          recordedSummary: recordedSummary(ctx.db, period.start, period.end),
          answer,
        },
        'manual',
      ),
    );
    const proposalId = newId();
    ai.checkinProposals.set(proposalId, {
      id: proposalId,
      checkinId: input.checkinId ?? null,
      periodStart: period.start,
      periodEnd: period.end,
      answer,
      createdAt: Date.now(),
    });
    return {
      proposalId,
      checkinId: input.checkinId ?? null,
      periodStart: period.start,
      periodEnd: period.end,
      answer,
      transcribed,
      intervals: res.value.intervals.map((iv) => {
        const taskId = existingTaskId(ctx.db, iv.task);
        return {
          startAt: new Date(iv.start).toISOString(),
          endAt: new Date(iv.end).toISOString(),
          projectId: projectIdByName(ctx.db, iv.project),
          projectName: iv.project,
          taskId,
          label: iv.label || (taskId ? '' : (iv.task ?? '')) || 'Work',
          isWork: iv.is_work,
        };
      }),
      reason: res.value.reason,
      nextIntent: res.value.next_intent ?? input.nextIntent ?? null,
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    interpret_checkin: typeof command;
  }
}
