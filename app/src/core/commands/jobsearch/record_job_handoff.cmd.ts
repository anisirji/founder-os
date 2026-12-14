import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobApplications } from '../../db/schema';
import { logActivity } from '../../jobsearch/records';
import { activityRow, agentId, evidenceList, JOBS_MCP_GROUP, text } from './schemas';

const command = defineCommand({
  name: 'record_job_handoff',
  description:
    'End-of-session handoff: what was done, what remains uncertain, and EXACTLY where the next session should resume. It stays in the briefing\'s "interrupted" list until resolved.',
  input: z.object({
    summary: text(4000).min(1),
    resumePoint: text(2000).min(1, 'Say where to resume'),
    applicationId: z.string().nullish(),
    uncertain: z.boolean().default(false),
    evidence: evidenceList.optional(),
    agentId,
  }),
  output: activityRow,
  mutates: true,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    if (input.applicationId) ctx.getOrThrow(jobApplications, input.applicationId);
    return logActivity(ctx, {
      kind: 'handoff',
      action: 'handoff',
      outcome: input.uncertain ? 'uncertain' : 'info',
      summary: input.summary,
      resumePoint: input.resumePoint,
      applicationId: input.applicationId,
      evidence: input.evidence,
      agentId: input.agentId,
    });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    record_job_handoff: typeof command;
  }
}
