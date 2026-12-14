import { and, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { JOB_DOCUMENT_KINDS, jobDocuments } from '../../db/tables/jobsearch';
import { documentRow, JOBS_MCP_GROUP } from './schemas';

const command = defineCommand({
  name: 'list_job_documents',
  description:
    'List résumés / cover letters (newest first) by application, opportunity, kind or lineage; Markdown omitted unless withContent.',
  input: z.object({
    applicationId: z.string().optional(),
    opportunityId: z.string().optional(),
    kind: z.enum(JOB_DOCUMENT_KINDS).optional(),
    lineageId: z.string().optional(),
    lockedOnly: z.boolean().default(false),
    withContent: z.boolean().default(false),
    limit: z.number().int().min(1).max(500).default(100),
  }),
  output: z.array(documentRow),
  mutates: false,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const rows = ctx.db
      .select()
      .from(jobDocuments)
      .where(
        and(
          isNull(jobDocuments.deletedAt),
          input.applicationId ? eq(jobDocuments.applicationId, input.applicationId) : undefined,
          input.opportunityId ? eq(jobDocuments.opportunityId, input.opportunityId) : undefined,
          input.kind ? eq(jobDocuments.kind, input.kind) : undefined,
          input.lineageId ? eq(jobDocuments.lineageId, input.lineageId) : undefined,
        ),
      )
      .orderBy(desc(jobDocuments.createdAt), desc(jobDocuments.version))
      .limit(input.limit)
      .all()
      .filter((d) => !input.lockedOnly || !!d.lockedAt);
    return input.withContent ? rows : rows.map((d) => ({ ...d, markdown: null }));
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_job_documents: typeof command;
  }
}
