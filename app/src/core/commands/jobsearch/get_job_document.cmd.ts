import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobDocuments } from '../../db/tables/jobsearch';
import { documentRow, JOBS_MCP_GROUP } from './schemas';

const command = defineCommand({
  name: 'get_job_document',
  description:
    'Read one résumé / cover letter version (Markdown source, PDF paths, lock state) and its version list.',
  input: z.object({ id: z.string().min(1) }),
  output: z.object({
    document: documentRow,
    versions: z.array(
      z.object({
        id: z.string(),
        version: z.number(),
        lockedAt: z.string().nullable(),
        createdAt: z.string(),
      }),
    ),
  }),
  mutates: false,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const document = ctx.getOrThrow(jobDocuments, input.id);
    const versions = ctx.db
      .select({
        id: jobDocuments.id,
        version: jobDocuments.version,
        lockedAt: jobDocuments.lockedAt,
        createdAt: jobDocuments.createdAt,
      })
      .from(jobDocuments)
      .where(and(eq(jobDocuments.lineageId, document.lineageId), isNull(jobDocuments.deletedAt)))
      .orderBy(asc(jobDocuments.version))
      .all();
    return { document, versions };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_job_document: typeof command;
  }
}
