import { and, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobApplications } from '../../db/schema';
import { jobActivity, jobClaims, jobSubmissions } from '../../db/tables/jobsearch';
import {
  addEvidence,
  applyApplicationEffects,
  logActivity,
  openClaimRow,
  PRE_SUBMIT_STAGES,
  submissionResource,
} from '../../jobsearch/records';
import { scrubOtp } from '../../jobsearch/scrub';
import { agentId, applicationRow, evidenceList, JOBS_MCP_GROUP, submissionRow, text } from './schemas';

const command = defineCommand({
  name: 'record_submission_result',
  description:
    'Record what happened after Submit: "confirmed" ONLY with a confirmation or evidence (confirmation page/number, email, portal state) — marks the application applied and logs goal progress; "unknown" when the outcome could not be verified (verify before any retry); "failed" when it definitely did not go through. Releases your claim.',
  input: z.object({
    submissionId: z.string().min(1),
    outcome: z.enum(['confirmed', 'unknown', 'failed']),
    confirmation: text(1000).nullish(),
    evidence: evidenceList.optional(),
    note: text(2000).nullish(),
    agentId: agentId.nullish(),
  }),
  output: z.object({
    submission: submissionRow,
    application: applicationRow,
    progressLogged: z.number().int(),
  }),
  mutates: true,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const sub = ctx.getOrThrow(jobSubmissions, input.submissionId);
    const app = ctx.getOrThrow(jobApplications, sub.applicationId);
    const from = sub.status;
    const okFrom = ctx.actor === 'user' ? ['prepared', 'attempting', 'unknown'] : ['attempting', 'unknown'];
    if (!okFrom.includes(from))
      throw new CommandError('conflict', `Submission is ${from}; cannot record ${input.outcome}`);
    if (input.outcome === 'unknown' && from === 'unknown')
      throw new CommandError('conflict', 'Already unknown');
    const evidence = addEvidence(sub.evidence, input.evidence, ctx.nowIso);
    if (input.outcome === 'confirmed' && !input.confirmation && !input.evidence?.length)
      throw new CommandError(
        'validation_error',
        'confirmation: A submission is confirmed only with a confirmation or evidence',
        'confirmation',
      );
    const submission = ctx.update(jobSubmissions, sub.id, {
      status: input.outcome,
      completedAt: input.outcome === 'unknown' ? null : ctx.nowIso,
      confirmation: scrubOtp(input.confirmation ?? sub.confirmation),
      evidence,
      note: scrubOtp(input.note ?? sub.note),
    });

    let application: typeof app;
    let logged = 0;
    const label = `${app.company} — ${app.role}`;
    if (input.outcome === 'confirmed') {
      const before = app;
      const ev = input.confirmation
        ? [...(input.evidence ?? []), { kind: 'confirmation', ref: input.confirmation }]
        : (input.evidence ?? []);
      application = ctx.update(jobApplications, app.id, {
        submissionStatus: 'submitted',
        submittedAt: ctx.nowIso,
        stage: PRE_SUBMIT_STAGES.has(app.stage) ? 'applied' : app.stage,
        evidence: addEvidence(app.evidence, ev, ctx.nowIso),
        lastEventAt: ctx.nowIso,
        lastEvent: `Submitted (confirmed, attempt ${sub.attempt})`,
      });
      const out = applyApplicationEffects(ctx, before, application);
      application = out.row;
      logged = out.logged;
    } else if (input.outcome === 'unknown') {
      application = ctx.update(jobApplications, app.id, {
        submissionStatus: 'unknown',
        lastEventAt: ctx.nowIso,
        lastEvent: 'Submission outcome unknown — verify before retrying',
        nextAction:
          'Verify whether the submission went through (portal / confirmation email) before retrying',
      });
    } else {
      application = ctx.update(jobApplications, app.id, {
        submissionStatus: 'none',
        lastEventAt: ctx.nowIso,
        lastEvent: `Submission attempt ${sub.attempt} failed`,
      });
    }
    // the "submission started" / earlier "unknown" entries are no longer interrupted items
    const started = ctx.db
      .select()
      .from(jobActivity)
      .where(
        and(
          eq(jobActivity.applicationId, app.id),
          inArray(jobActivity.action, ['submission_started', 'submission_result']),
          isNull(jobActivity.resolvedAt),
          isNull(jobActivity.deletedAt),
        ),
      )
      .all();
    for (const a of started)
      ctx.update(jobActivity, a.id, { resolvedAt: ctx.nowIso, resolution: `Outcome: ${input.outcome}` });
    logActivity(ctx, {
      action: 'submission_result',
      outcome:
        input.outcome === 'confirmed' ? 'succeeded' : input.outcome === 'unknown' ? 'uncertain' : 'failed',
      summary: `Submission ${input.outcome} for ${label}${input.note ? `: ${input.note}` : ''}`,
      agentId: input.agentId,
      applicationId: app.id,
      evidence: input.evidence,
      resumePoint:
        input.outcome === 'unknown'
          ? 'Check the portal / confirmation email, then record confirmed or failed'
          : null,
    });
    const claim = openClaimRow(ctx.db, submissionResource(app.id));
    if (claim && (ctx.actor === 'user' || claim.agentId === input.agentId))
      ctx.update(jobClaims, claim.id, { releasedAt: ctx.nowIso, releaseReason: 'completed' });
    return { submission, application, progressLogged: logged };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    record_submission_result: typeof command;
  }
}
