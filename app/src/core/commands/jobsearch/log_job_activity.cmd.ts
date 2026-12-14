import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobApplications } from '../../db/schema';
import { ACTIVITY_OUTCOMES, jobOpportunities } from '../../db/tables/jobsearch';
import { logActivity, touchApplication } from '../../jobsearch/records';
import { activityRow, agentId, evidenceList, JOBS_MCP_GROUP, text } from './schemas';

const command = defineCommand({
  name: 'log_job_activity',
  description:
    'Record what an agent attempted and what happened (attempted / succeeded / failed / uncertain / info), with evidence and where to resume. Record meaningful results immediately so an interrupted session leaves a checkpoint. kind=blocker for something that stops the work.',
  input: z.object({
    action: text(80).min(1),
    summary: text(2000).min(1),
    outcome: z.enum(ACTIVITY_OUTCOMES).default('info'),
    kind: z.enum(['action', 'note', 'blocker']).default('action'),
    applicationId: z.string().nullish(),
    opportunityId: z.string().nullish(),
    evidence: evidenceList.optional(),
    resumePoint: text(1000).nullish(),
    agentId: agentId.nullish(),
    /** also make this the application's last meaningful event */
    meaningful: z.boolean().default(false),
  }),
  output: activityRow,
  mutates: true,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    if (input.applicationId) ctx.getOrThrow(jobApplications, input.applicationId);
    if (input.opportunityId) ctx.getOrThrow(jobOpportunities, input.opportunityId);
    const row = logActivity(ctx, input);
    if (input.meaningful && input.applicationId) touchApplication(ctx, input.applicationId, input.summary);
    return row;
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    log_job_activity: typeof command;
  }
}
