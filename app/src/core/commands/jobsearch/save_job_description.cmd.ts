import { createHash } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobDescriptionSnapshots, jobOpportunities } from '../../db/tables/jobsearch';
import { scrubOtp } from '../../jobsearch/scrub';
import { isoDateTime, JOBS_MCP_GROUP, snapshotRow, text } from './schemas';

const command = defineCommand({
  name: 'save_job_description',
  description:
    'Save an immutable job-description snapshot for an opportunity (stored as untrusted data; identical text is not stored twice). Becomes the current snapshot used for tailoring and submissions.',
  input: z.object({
    opportunityId: z.string().min(1),
    content: z.string().trim().min(1, 'Content is required').max(200_000),
    sourceUrl: text(2000).nullish(),
    capturedAt: isoDateTime.nullish(),
  }),
  output: z.object({ snapshot: snapshotRow, created: z.boolean() }),
  mutates: true,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const opp = ctx.getOrThrow(jobOpportunities, input.opportunityId);
    const content = scrubOtp(input.content);
    const hash = createHash('sha256').update(content).digest('hex');
    const existing = ctx.db
      .select()
      .from(jobDescriptionSnapshots)
      .where(
        and(
          eq(jobDescriptionSnapshots.opportunityId, opp.id),
          eq(jobDescriptionSnapshots.contentHash, hash),
          isNull(jobDescriptionSnapshots.deletedAt),
        ),
      )
      .get();
    const snapshot =
      existing ??
      ctx.insert(jobDescriptionSnapshots, {
        opportunityId: opp.id,
        content,
        contentHash: hash,
        sourceUrl: input.sourceUrl ?? null,
        capturedAt: input.capturedAt ?? ctx.nowIso,
      });
    ctx.update(jobOpportunities, opp.id, { currentSnapshotId: snapshot.id });
    return { snapshot, created: !existing };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    save_job_description: typeof command;
  }
}
