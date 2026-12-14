import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { goalIndicators, JOB_STAGES, jobApplications } from '../../db/schema';
import { jobOpportunities } from '../../db/tables/jobsearch';
import { resolveFollowUpAt } from '../../trackers/feed';
import {
  addEvidence,
  applyApplicationEffects,
  getOpportunity,
  logActivity,
  PRE_SUBMIT_STAGES,
  SUBMITTED_STAGES,
} from '../../jobsearch/records';
import { scrubOtp } from '../../jobsearch/scrub';
import { followUpInput, localDate } from '../trackers/schemas';
import { agentId, applicationWithProgress, evidenceList, isoDateTime, JOBS_MCP_GROUP, text } from './schemas';

const command = defineCommand({
  name: 'update_job_application',
  description:
    'Change an application: stage, next action + due date, last meaningful event, evidence, follow-up date, notes. Moving into applied/interview/offer logs goal progress once; the AI must attach evidence (confirmation, email, portal state) to mark something submitted. Follow-up date changes move the follow-up task; rejected/withdrawn drops it.',
  input: z.object({
    id: z.string(),
    company: text(120).min(1, 'Company is required').optional(),
    role: text(160).min(1, 'Role is required').optional(),
    link: text(1000).nullish(),
    appliedAt: localDate.nullish(),
    stage: z.enum(JOB_STAGES).optional(),
    followUpAt: followUpInput.nullish(),
    notes: text(4000).nullish(),
    goalIndicatorId: z.string().nullish(),
    nextAction: text(500).nullish(),
    nextActionDueAt: isoDateTime.nullish(),
    /** last meaningful event, e.g. "Recruiter asked for notice period" */
    event: text(500).nullish(),
    addEvidence: evidenceList.optional(),
    agentId: agentId.nullish(),
  }),
  output: applicationWithProgress,
  mutates: true,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const before = ctx.getOrThrow(jobApplications, input.id);
    const patch: Partial<typeof jobApplications.$inferInsert> = {};
    if (input.company !== undefined) patch.company = input.company;
    if (input.role !== undefined) patch.role = input.role;
    if (input.link !== undefined) patch.link = input.link || null;
    if (input.appliedAt !== undefined) patch.appliedAt = input.appliedAt;
    if (input.stage !== undefined) patch.stage = input.stage;
    if (input.followUpAt !== undefined) patch.followUpAt = resolveFollowUpAt(ctx, input.followUpAt);
    if (input.notes !== undefined) patch.notes = scrubOtp(input.notes || null);
    if (input.nextAction !== undefined) patch.nextAction = input.nextAction || null;
    if (input.nextActionDueAt !== undefined) patch.nextActionDueAt = input.nextActionDueAt ?? null;
    if (input.goalIndicatorId !== undefined) {
      if (input.goalIndicatorId) ctx.getOrThrow(goalIndicators, input.goalIndicatorId);
      patch.goalIndicatorId = input.goalIndicatorId;
    }
    const evidence = addEvidence(before.evidence, input.addEvidence, ctx.nowIso);
    if (input.addEvidence?.length) patch.evidence = evidence;

    const stage = input.stage ?? before.stage;
    const nowSubmitted = SUBMITTED_STAGES.has(stage) && PRE_SUBMIT_STAGES.has(before.stage);
    if (nowSubmitted && before.submissionStatus !== 'submitted') {
      // "Verify completion": the AI marks an application submitted only with supporting evidence
      if ((ctx.actor === 'ai' || ctx.actor === 'mcp') && !input.addEvidence?.length)
        throw new CommandError(
          'validation_error',
          'addEvidence: Marking an application submitted needs evidence (confirmation, email, portal state); use record_submission_result for submissions',
          'addEvidence',
        );
      patch.submissionStatus = 'submitted';
      patch.submittedAt = before.submittedAt ?? ctx.nowIso;
      if (!input.addEvidence?.length)
        patch.evidence = addEvidence(
          evidence,
          [{ kind: 'manual_entry', ref: `marked ${stage} by ${ctx.actor}` }],
          ctx.nowIso,
        );
    }
    const events: string[] = [];
    if (input.stage !== undefined && input.stage !== before.stage)
      events.push(`Stage ${before.stage} → ${input.stage}`);
    if (input.event) events.push(input.event);
    if (events.length) {
      patch.lastEventAt = ctx.nowIso;
      patch.lastEvent = scrubOtp(events.join('; ')).slice(0, 500);
    }
    const row = ctx.update(jobApplications, before.id, patch);
    if (row.opportunityId && (input.company !== undefined || input.role !== undefined)) {
      const opp = getOpportunity(ctx.db, row.opportunityId);
      if (opp) ctx.update(jobOpportunities, opp.id, { company: row.company, role: row.role });
    }
    const out = applyApplicationEffects(ctx, before, row);
    if (events.length || input.addEvidence?.length)
      logActivity(ctx, {
        action: 'application_updated',
        outcome: 'succeeded',
        summary: events.join('; ') || 'Evidence added',
        agentId: input.agentId,
        applicationId: row.id,
        evidence: input.addEvidence,
      });
    return { ...out.row, progressLogged: out.logged };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    update_job_application: typeof command;
  }
}
