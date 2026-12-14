import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { goalIndicators, JOB_STAGES, jobApplications } from '../../db/schema';
import { jobOpportunities } from '../../db/tables/jobsearch';
import { localDateOf } from '../../logic';
import { timezoneOf } from '../../goals/summary';
import { resolveFollowUpAt } from '../../trackers/feed';
import { applyApplicationEffects, logActivity, PRE_SUBMIT_STAGES } from '../../jobsearch/records';
import { scrubOtp } from '../../jobsearch/scrub';
import { followUpInput, localDate } from '../trackers/schemas';
import { agentId, applicationWithProgress, isoDateTime, JOBS_MCP_GROUP, text } from './schemas';

const command = defineCommand({
  name: 'create_job_application',
  description:
    'Create the application record for an opportunity (opportunityId) or log one directly (company, role, link: the Goals job tracker). Without an opportunityId the stage defaults to applied and the opening is deduped across boards; with one it defaults to saved. Reaching applied logs +1 to the "applications" goal/indicator; a follow-up date creates a follow-up task.',
  input: z.object({
    opportunityId: z.string().nullish(),
    company: text(120).min(1, 'Company is required').optional(),
    role: text(160).min(1, 'Role is required').optional(),
    link: text(1000).nullish(),
    board: text(100).nullish(),
    employerJobId: text(120).nullish(),
    /** local date; default today when applied */
    appliedAt: localDate.nullish(),
    stage: z.enum(JOB_STAGES).optional(),
    followUpAt: followUpInput.nullish(),
    notes: text(4000).nullish(),
    goalIndicatorId: z.string().nullish(),
    nextAction: text(500).nullish(),
    nextActionDueAt: isoDateTime.nullish(),
    agentId: agentId.nullish(),
  }),
  output: applicationWithProgress,
  mutates: true,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    if (input.goalIndicatorId) ctx.getOrThrow(goalIndicators, input.goalIndicatorId);
    let opp;
    if (input.opportunityId) {
      opp = ctx.getOrThrow(jobOpportunities, input.opportunityId);
    } else {
      if (!input.company)
        throw new CommandError('validation_error', 'company: Company is required', 'company');
      if (!input.role) throw new CommandError('validation_error', 'role: Role is required', 'role');
      const res = ctx.run('upsert_job_opportunity', {
        company: input.company,
        role: input.role,
        url: input.link || null,
        board: input.board ?? null,
        employerJobId: input.employerJobId ?? null,
        agentId: input.agentId ?? null,
      });
      opp = res.opportunity;
    }
    const existing = ctx.db
      .select({ id: jobApplications.id })
      .from(jobApplications)
      .where(and(eq(jobApplications.opportunityId, opp.id), isNull(jobApplications.deletedAt)))
      .get();
    if (existing)
      throw new CommandError(
        'conflict',
        `Already tracked: ${opp.company} — ${opp.role} is application ${existing.id} (same opening)`,
      );
    const stage = input.stage ?? (input.opportunityId ? 'saved' : 'applied');
    // logging a row past the pre-submit stages means the owner (or an agent with evidence) applied
    const submitted = !PRE_SUBMIT_STAGES.has(stage);
    const appliedAt = submitted
      ? (input.appliedAt ?? localDateOf(ctx.nowIso, timezoneOf(ctx.db)))
      : (input.appliedAt ?? null);
    const row = ctx.insert(jobApplications, {
      opportunityId: opp.id,
      company: input.company ?? opp.company,
      role: input.role ?? opp.role,
      link: input.link || opp.links[0]?.url || null,
      appliedAt,
      stage,
      followUpAt: resolveFollowUpAt(ctx, input.followUpAt),
      notes: scrubOtp(input.notes || null),
      goalIndicatorId: input.goalIndicatorId ?? null,
      nextAction: input.nextAction ?? null,
      nextActionDueAt: input.nextActionDueAt ?? null,
      submissionStatus: submitted ? 'submitted' : 'none',
      submittedAt: submitted ? ctx.nowIso : null,
      lastEventAt: ctx.nowIso,
      lastEvent: submitted ? `Logged as ${stage}` : `Tracking started (${stage})`,
      evidence: submitted
        ? [
            {
              kind: 'manual_entry',
              ref: `logged by ${input.agentId ?? ctx.actor}`,
              note: null,
              at: ctx.nowIso,
            },
          ]
        : [],
    });
    const out = applyApplicationEffects(ctx, null, row);
    logActivity(ctx, {
      action: 'application_created',
      outcome: 'succeeded',
      summary: `Application ${out.row.company} — ${out.row.role} (${stage})`,
      agentId: input.agentId,
      applicationId: out.row.id,
      opportunityId: opp.id,
    });
    return { ...out.row, progressLogged: out.logged };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    create_job_application: typeof command;
  }
}
