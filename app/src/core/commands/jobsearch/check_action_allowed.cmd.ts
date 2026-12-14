import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { checkActionAllowed, type CheckResult } from '../../jobsearch/check';
import { ACTION_CATEGORIES } from '../../jobsearch/types';
import { agentId, JOBS_MCP_GROUP, jobCompensationSchema, text } from './schemas';

const command = defineCommand({
  name: 'check_action_allowed',
  description:
    'Deterministic policy check to run BEFORE every external action (search_save, tailor_draft, submit, reply, follow_up, outreach): permission on, daily limits, conditions, excluded employers, duplicate/uncertain submissions, claims. Unknown salary or location eligibility is not allowed unless the policy says so. Returns allowed + reasons.',
  input: z.object({
    category: z.enum(ACTION_CATEGORIES),
    applicationId: z.string().nullish(),
    opportunityId: z.string().nullish(),
    conversationId: z.string().nullish(),
    agentId: agentId.nullish(),
    /** facts not (yet) on the records; record values are used when omitted */
    context: z
      .object({
        company: text(200).nullish(),
        role: text(200).nullish(),
        roleFamily: text(100).nullish(),
        seniority: text(60).nullish(),
        locationEligibility: z.enum(['eligible', 'ineligible', 'unknown']).nullish(),
        remoteMode: z.enum(['remote', 'hybrid', 'onsite', 'unknown']).nullish(),
        compensation: jobCompensationSchema.nullish(),
        employmentType: text(60).nullish(),
        replyKind: text(60).nullish(),
        includesCommitment: z.boolean().nullish(),
        usesUnverifiedFacts: z.boolean().nullish(),
      })
      .default({}),
  }),
  output: z.custom<CheckResult>(),
  mutates: false,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    return checkActionAllowed(ctx.db, input, ctx.nowIso);
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    check_action_allowed: typeof command;
  }
}
