import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobApplications } from '../../db/schema';
import { jobDescriptionSnapshots, jobDocuments, jobSubmissions } from '../../db/tables/jobsearch';
import {
  currentProfile,
  getOpportunity,
  logActivity,
  PRE_SUBMIT_STAGES,
  touchApplication,
} from '../../jobsearch/records';
import { submissionAnswerSchema } from '../../jobsearch/types';
import { agentId, JOBS_MCP_GROUP, submissionRow, text } from './schemas';

const command = defineCommand({
  name: 'prepare_job_submission',
  description:
    'SAVE BEFORE SUBMITTING: freeze exactly what will be sent — résumé (and cover letter) document versions, job-description snapshot, profile version and the exact form answers. The documents become immutable. Then claim "submission:<applicationId>", start_job_submission, submit, and record_submission_result.',
  input: z.object({
    applicationId: z.string().min(1),
    materials: z.object({
      resumeDocumentId: z.string().min(1),
      coverLetterDocumentId: z.string().nullish(),
      /** default: the opportunity's current snapshot */
      jdSnapshotId: z.string().nullish(),
      /** default: the résumé's profile version, else the current one */
      profileVersion: z.number().int().min(0).nullish(),
      answers: z.array(submissionAnswerSchema).max(100).default([]),
    }),
    agentId: agentId.nullish(),
    note: text(1000).nullish(),
  }),
  output: submissionRow,
  mutates: true,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const app = ctx.getOrThrow(jobApplications, input.applicationId);
    if (app.submissionStatus === 'submitted')
      throw new CommandError('conflict', 'Already submitted (confirmed)');
    if (app.submissionStatus === 'unknown')
      throw new CommandError(
        'conflict',
        'The last submission outcome is unknown; verify it before preparing another',
      );
    if (app.submissionStatus === 'in_progress')
      throw new CommandError('conflict', 'A submission attempt is in progress');
    const m = input.materials;
    const resume = ctx.getOrThrow(jobDocuments, m.resumeDocumentId);
    if (resume.kind !== 'resume')
      throw new CommandError(
        'validation_error',
        'materials.resumeDocumentId: Not a résumé',
        'materials.resumeDocumentId',
      );
    const cover = m.coverLetterDocumentId ? ctx.getOrThrow(jobDocuments, m.coverLetterDocumentId) : null;
    if (cover && cover.kind !== 'cover_letter')
      throw new CommandError(
        'validation_error',
        'materials.coverLetterDocumentId: Not a cover letter',
        'materials.coverLetterDocumentId',
      );
    const opp = getOpportunity(ctx.db, app.opportunityId);
    const jdSnapshotId = m.jdSnapshotId ?? resume.jdSnapshotId ?? opp?.currentSnapshotId ?? null;
    if (jdSnapshotId) ctx.getOrThrow(jobDescriptionSnapshots, jdSnapshotId);
    const profileVersion = m.profileVersion ?? resume.profileVersion ?? currentProfile(ctx.db)!.version;
    if (!currentProfile(ctx.db, profileVersion))
      throw new CommandError(
        'not_found',
        `Profile version ${profileVersion} not found`,
        'materials.profileVersion',
      );

    // an earlier prepared-but-never-started submission is superseded
    const prepared = ctx.db
      .select()
      .from(jobSubmissions)
      .where(
        and(
          eq(jobSubmissions.applicationId, app.id),
          eq(jobSubmissions.status, 'prepared'),
          isNull(jobSubmissions.deletedAt),
        ),
      )
      .all();
    for (const p of prepared)
      ctx.update(jobSubmissions, p.id, { status: 'failed', note: 'Superseded by a newer preparation' });
    const attempt =
      Number(
        ctx.db
          .select({ n: sql<number>`max(${jobSubmissions.attempt})` })
          .from(jobSubmissions)
          .where(eq(jobSubmissions.applicationId, app.id))
          .get()?.n ?? 0,
      ) + 1;
    const row = ctx.insert(jobSubmissions, {
      applicationId: app.id,
      attempt,
      status: 'prepared',
      jdSnapshotId,
      profileVersion,
      resumeDocumentId: resume.id,
      coverLetterDocumentId: cover?.id ?? null,
      answers: m.answers.map((a) => ({
        question: a.question,
        answer: a.answer,
        answerId: a.answerId ?? null,
      })),
      agentId: input.agentId ?? null,
      note: input.note ?? null,
    });
    for (const d of [resume, cover]) {
      if (d && !d.lockedAt)
        ctx.update(jobDocuments, d.id, {
          lockedAt: ctx.nowIso,
          lockedBySubmissionId: row.id,
          applicationId: d.applicationId ?? app.id,
        });
    }
    touchApplication(ctx, app.id, `Materials saved for submission (attempt ${attempt})`, {
      ...(PRE_SUBMIT_STAGES.has(app.stage) ? { stage: 'ready' as const } : {}),
    });
    logActivity(ctx, {
      action: 'submission_prepared',
      outcome: 'succeeded',
      summary: `Prepared submission ${attempt}: résumé v${resume.version}${cover ? `, cover letter v${cover.version}` : ''}, ${m.answers.length} answer(s), profile v${profileVersion}`,
      agentId: input.agentId,
      applicationId: app.id,
    });
    return row;
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    prepare_job_submission: typeof command;
  }
}
