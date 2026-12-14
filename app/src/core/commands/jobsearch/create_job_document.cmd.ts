import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { newId } from '../../db/ids';
import { jobApplications } from '../../db/schema';
import { JOB_DOCUMENT_KINDS, jobDescriptionSnapshots, jobDocuments } from '../../db/tables/jobsearch';
import { currentProfile, getOpportunity, logActivity } from '../../jobsearch/records';
import { agentId, documentRow, JOBS_MCP_GROUP, text } from './schemas';

const command = defineCommand({
  name: 'create_job_document',
  description:
    'Save a new résumé / cover letter (Markdown source) tailored from the verified profile, linked to an application or opportunity. Records the profile version and job-description snapshot it was made from. Render the résumé with render_resume_pdf.',
  input: z.object({
    kind: z.enum(JOB_DOCUMENT_KINDS),
    title: text(200).min(1, 'Title is required'),
    markdown: z.string().max(100_000).min(1, 'Markdown is required'),
    applicationId: z.string().nullish(),
    opportunityId: z.string().nullish(),
    /** default: the current profile version */
    profileVersion: z.number().int().min(0).nullish(),
    /** default: the opportunity's current snapshot */
    jdSnapshotId: z.string().nullish(),
    agentId: agentId.nullish(),
  }),
  output: documentRow,
  mutates: true,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const app = input.applicationId ? ctx.getOrThrow(jobApplications, input.applicationId) : null;
    const opp = getOpportunity(ctx.db, input.opportunityId ?? app?.opportunityId);
    if (input.opportunityId && !opp)
      throw new CommandError('not_found', 'Opportunity not found', 'opportunityId');
    if (input.jdSnapshotId) ctx.getOrThrow(jobDescriptionSnapshots, input.jdSnapshotId);
    const profileVersion = input.profileVersion ?? currentProfile(ctx.db)!.version;
    if (!currentProfile(ctx.db, profileVersion))
      throw new CommandError('not_found', `Profile version ${profileVersion} not found`, 'profileVersion');
    const id = newId(ctx.now.getTime());
    const row = ctx.insert(jobDocuments, {
      id,
      kind: input.kind,
      title: input.title,
      lineageId: id,
      version: 1,
      format: 'markdown',
      markdown: input.markdown,
      applicationId: app?.id ?? null,
      opportunityId: opp?.id ?? null,
      profileVersion,
      jdSnapshotId: input.jdSnapshotId ?? opp?.currentSnapshotId ?? null,
    });
    logActivity(ctx, {
      action: 'document_created',
      outcome: 'succeeded',
      summary: `${input.kind.replace('_', ' ')} "${input.title}" (profile v${profileVersion})`,
      agentId: input.agentId,
      applicationId: app?.id ?? null,
      opportunityId: opp?.id ?? null,
    });
    return row;
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    create_job_document: typeof command;
  }
}
