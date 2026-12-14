import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobDocuments } from '../../db/tables/jobsearch';
import { currentProfile } from '../../jobsearch/records';
import { documentRow, JOBS_MCP_GROUP, text } from './schemas';

const command = defineCommand({
  name: 'update_job_document',
  description:
    'Edit a résumé / cover letter. A document attached to a submission is immutable: the edit becomes a NEW version (the employer’s copy never changes). newVersion=true also keeps the old draft.',
  input: z.object({
    id: z.string().min(1),
    title: text(200).min(1).optional(),
    markdown: z.string().max(100_000).min(1).optional(),
    profileVersion: z.number().int().min(0).nullish(),
    jdSnapshotId: z.string().nullish(),
    newVersion: z.boolean().default(false),
  }),
  output: z.object({ document: documentRow, newVersion: z.boolean() }),
  mutates: true,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const doc = ctx.getOrThrow(jobDocuments, input.id);
    if (input.markdown !== undefined && doc.format !== 'markdown')
      throw new CommandError(
        'validation_error',
        'Only Markdown documents can be edited; upload a new file instead',
        'markdown',
      );
    if (input.profileVersion != null && !currentProfile(ctx.db, input.profileVersion))
      throw new CommandError(
        'not_found',
        `Profile version ${input.profileVersion} not found`,
        'profileVersion',
      );
    const patch = {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.markdown !== undefined ? { markdown: input.markdown } : {}),
      ...(input.profileVersion != null ? { profileVersion: input.profileVersion } : {}),
      ...(input.jdSnapshotId !== undefined ? { jdSnapshotId: input.jdSnapshotId } : {}),
    };
    if (!Object.keys(patch).length) throw new CommandError('validation_error', 'Nothing to change');
    if (doc.lockedAt || input.newVersion) {
      const max = ctx.db
        .select({ v: sql<number>`max(${jobDocuments.version})` })
        .from(jobDocuments)
        .where(and(eq(jobDocuments.lineageId, doc.lineageId)))
        .get();
      const row = ctx.insert(jobDocuments, {
        kind: doc.kind,
        title: doc.title,
        lineageId: doc.lineageId,
        version: Number(max?.v ?? doc.version) + 1,
        previousId: doc.id,
        format: doc.format,
        markdown: doc.markdown,
        filePath: doc.filePath,
        fileName: doc.fileName,
        applicationId: doc.applicationId,
        opportunityId: doc.opportunityId,
        profileVersion: doc.profileVersion,
        jdSnapshotId: doc.jdSnapshotId,
        ...patch,
      });
      return { document: row, newVersion: true };
    }
    const changesContent = input.markdown !== undefined && input.markdown !== doc.markdown;
    const row = ctx.update(jobDocuments, doc.id, {
      ...patch,
      ...(changesContent ? { renderedPdfPath: null, renderedAt: null } : {}),
    });
    return { document: row, newVersion: false };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    update_job_document: typeof command;
  }
}
