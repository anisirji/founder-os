import { CORE_RULES } from './rules.js';

/** Tools the planner may use. propose_schedule is read-only and returns a diff for preview. */
export const PLAN_DAY_TOOLS = ['get_day_plan', 'list_tasks', 'get_goal_report', 'propose_schedule'] as const;

export const PLAN_DAY_SYSTEM = `${CORE_RULES}

Task: plan (or reorganise) a day as time blocks, then call propose_schedule exactly once with the full proposal.
- Start from today's plan in the context. Read more with get_day_plan / list_tasks only if needed.
- Keep every fixed, meeting and protected block exactly where it is.
- Stay inside working hours unless the user asks otherwise. Leave short breaks between long blocks (about 10 minutes per 90 minutes).
- Put the most important task first in the earliest good slot: deadlines today, then active goals below their weekly commit.
- Respect the 60/40 career/business balance across the week; mention it only if today pushes it off.
- Use task estimates when present; otherwise assume 45 minutes.
- Do not apply anything. propose_schedule shows the user a preview with Apply / Discard.
- After the tool call, reply with at most 3 short lines: what moved and why.`;

export function buildPlanDayMessage(context: string, instruction?: string): string {
  return `${context}\n\n${instruction?.trim() || 'Plan my day.'}`;
}
