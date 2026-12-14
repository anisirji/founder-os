import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobApplications } from '../../db/schema';
import { jobSubmissions } from '../../db/tables/jobsearch';
import { checkActionAllowed } from '../../jobsearch/check';
import { activeClaim, logActivity, submissionResource, touchApplication } from '../../jobsearch/records';
import { agentId, JOBS_MCP_GROUP, submissionRow } from './schemas';

const command = defineCommand({
  name: 'start_job_submission',
  description:
    'Mark a prepared submission as being submitted NOW (right before pressing Submit). Agents must hold the live claim "submission:<applicationId>" and pass the submit policy check. If the browser fails afterwards, record outcome "unknown" — never retry blindly.',
  input: z.object({ submissionId: z.string().min(1), agentId: agentId.nullish() }),
  output: submissionRow,
  mutates: true,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const sub = ctx.getOrThrow(jobSubmissions, input.submissionId);
    if (sub.status !== 'prepared')
      throw new CommandError('conflict', `Submission is ${sub.status}, not prepared`);
    const app = ctx.getOrThrow(jobApplications, sub.applicationId);
    const resource = submissionResource(app.id);
    if (ctx.actor !== 'user') {
      if (!input.agentId)
        throw new CommandError('validation_error', 'agentId: Required for agents', 'agentId');
      const claim = activeClaim(ctx.db, resource, ctx.nowIso);
      if (!claim || claim.agentId !== input.agentId)
        throw new CommandError(
          'conflict',
          claim ? `${resource} is claimed by ${claim.agentId}` : `Claim ${resource} first (claim_job_task)`,
        );
      const check = checkActionAllowed(
        ctx.db,
        { category: 'submit', applicationId: app.id, agentId: input.agentId },
        ctx.nowIso,
      );
      if (!check.allowed) throw new CommandError('not_allowed', `Submit not allowed: ${check.reason}`);
    }
    const row = ctx.update(jobSubmissions, sub.id, {
      status: 'attempting',
      attemptedAt: ctx.nowIso,
      agentId: input.agentId ?? sub.agentId,
    });
    touchApplication(ctx, app.id, `Submission attempt ${sub.attempt} started`, {
      submissionStatus: 'in_progress',
    });
    logActivity(ctx, {
      action: 'submission_started',
      outcome: 'attempted',
      summary: `Submitting attempt ${sub.attempt} for ${app.company} — ${app.role}`,
      agentId: input.agentId,
      applicationId: app.id,
      resumePoint:
        'If interrupted: verify on the portal / email whether it went through, then record_submission_result',
    });
    return row;
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    start_job_submission: typeof command;
  }
}
