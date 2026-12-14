import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { getAi } from '../../ai/runtime';
import { proposedInterval } from './shared';

/**
 * The user confirmed (possibly edited) AI-proposed check-in intervals: record them by running the tracking
 * domain's `record_checkin` BY NAME as actor `ai` (S3-16: confirmed intervals tagged ai after the user's
 * accept; one undo step). Tracking-domain contract:
 * `record_checkin { checkinId, kind: 'correct', intervals: [{ startAt, endAt, projectId?, taskId?, label? }], rawText }`
 * (`isWork` and `nextIntent` are sent too; period bounds only when there is no check-in row).
 */
const command = defineCommand({
  name: 'confirm_checkin_interpretation',
  description: 'Save confirmed AI-proposed check-in intervals.',
  input: z.object({
    proposalId: z.string(),
    intervals: z.array(proposedInterval).min(1).max(50),
    nextIntent: z.string().max(300).nullable().optional(),
  }),
  output: z.object({ undoToken: z.string().nullable(), data: z.unknown() }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  async run(_ctx, input) {
    const ai = getAi();
    const p = ai.checkinProposals.get(input.proposalId);
    if (!p)
      throw new CommandError('not_found', 'This interpretation has expired; interpret the answer again');
    for (const iv of input.intervals) {
      if (Date.parse(iv.endAt) <= Date.parse(iv.startAt))
        throw new CommandError('validation_error', 'Each interval must end after it starts', 'intervals');
      if (
        Date.parse(iv.startAt) < Date.parse(p.periodStart) - 60_000 ||
        Date.parse(iv.endAt) > Date.parse(p.periodEnd) + 60_000
      )
        throw new CommandError(
          'validation_error',
          'Intervals must stay inside the check-in period',
          'intervals',
        );
    }
    if (!ai.bus.has('record_checkin'))
      throw new CommandError('unavailable', 'Check-in recording (record_checkin) is not available yet');
    const res = await ai.bus.runRaw(
      'record_checkin',
      {
        ...(p.checkinId
          ? { checkinId: p.checkinId }
          : { periodStart: p.periodStart, periodEnd: p.periodEnd }),
        kind: 'correct',
        rawText: p.answer,
        ...(input.nextIntent ? { nextIntent: input.nextIntent } : {}),
        intervals: input.intervals.map((iv) => ({
          startAt: iv.startAt,
          endAt: iv.endAt,
          ...(iv.projectId ? { projectId: iv.projectId } : {}),
          ...(iv.taskId ? { taskId: iv.taskId } : {}),
          label: iv.label,
          isWork: iv.isWork,
        })),
      },
      { actor: 'ai', confirmed: true },
    );
    if (!res.ok) throw new CommandError(res.error.code, res.error.message, res.error.field);
    ai.checkinProposals.delete(input.proposalId);
    return { undoToken: res.undoToken ?? null, data: res.data };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    confirm_checkin_interpretation: typeof command;
  }
}
