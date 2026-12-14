import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { getAi } from '../../ai/runtime';
import { aiCommandCall } from './shared';

declare module '@shared/events' {
  interface AniEvents {
    /** "Plan my day" produced a proposal: the Timeline shows it as ghost blocks (Apply via apply_schedule). */
    'ai:schedule-proposal': { proposal: unknown; input: unknown; text: string; batchId: string };
  }
}

/**
 * "✦ Plan my day" (the Timeline calls it by name): one AI tool turn over get_day_plan / list_tasks /
 * get_goal_report / propose_schedule. propose_schedule (plan domain) is read-only and itself emits
 * `plan:proposal`, which the Timeline shows as ghost blocks; its output (`{ proposalId, changeCount, created,
 * moved, deleted, apply, summary, … }`) is returned here and also broadcast as `ai:schedule-proposal` for the
 * AI panel. Applying is the user's click (apply_schedule with the proposal's `apply` input, preview → confirm).
 */
const command = defineCommand({
  name: 'plan_my_day',
  description: 'Ask the AI to propose a plan for a day (preview only).',
  input: z.object({
    instruction: z.string().max(2000).optional(),
    /** local YYYY-MM-DD; default today */
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  }),
  output: z.object({
    text: z.string(),
    batchId: z.string(),
    proposal: z.unknown().nullable(),
    /** the propose_schedule input the AI used (apply_schedule takes the same shape) */
    proposalInput: z.unknown().nullable(),
  }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  async run(ctx, input) {
    const ai = getAi();
    const instruction = [input.date ? `Plan ${input.date}.` : '', input.instruction ?? '']
      .filter(Boolean)
      .join(' ')
      .trim();
    const turn = await aiCommandCall(() => ai.service.planDay(instruction || undefined, 'manual'));
    const call = [...turn.toolCalls]
      .reverse()
      .find((t) => t.call.name === 'propose_schedule' && !t.outcome.isError);
    const proposal = call?.outcome.data ?? null;
    const proposalInput = call?.call.input ?? null;
    if (proposal !== null)
      ctx.emit('ai:schedule-proposal', {
        proposal,
        input: proposalInput,
        text: turn.text,
        batchId: turn.batchId,
      });
    return { text: turn.text, batchId: turn.batchId, proposal, proposalInput };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    plan_my_day: typeof command;
  }
}
