import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { canonicalUrl, employerJobIdFromUrl } from '../../jobsearch/normalize';
import { findDuplicate } from '../../jobsearch/opportunities';
import { getApplication } from '../../jobsearch/records';
import { JOBS_MCP_GROUP, opportunityRow, text } from './schemas';

const command = defineCommand({
  name: 'check_job_duplicate',
  description:
    'Before saving or applying: is this opening already known (same employer job id or canonical listing URL on any board)? Returns the opportunity and whether/how it was applied.',
  input: z.object({
    company: text(200).min(1),
    url: text(2000).nullish(),
    employerJobId: text(120).nullish(),
  }),
  output: z.object({
    duplicate: z.boolean(),
    matchedBy: z.enum(['employer_job_id', 'canonical_url']).nullable(),
    opportunity: opportunityRow.nullable(),
    applicationId: z.string().nullable(),
    stage: z.string().nullable(),
    submissionStatus: z.string().nullable(),
    canonicalUrl: z.string().nullable(),
    employerJobId: z.string().nullable(),
  }),
  mutates: false,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const urls = input.url ? [input.url] : [];
    const dup = findDuplicate(ctx.db, { company: input.company, urls, employerJobId: input.employerJobId });
    const app = dup?.applicationId ? getApplication(ctx.db, dup.applicationId) : undefined;
    return {
      duplicate: !!dup,
      matchedBy: dup?.matchedBy ?? null,
      opportunity: dup?.opportunity ?? null,
      applicationId: dup?.applicationId ?? null,
      stage: app?.stage ?? null,
      submissionStatus: app?.submissionStatus ?? null,
      canonicalUrl: canonicalUrl(input.url),
      employerJobId: input.employerJobId ?? employerJobIdFromUrl(input.url),
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    check_job_duplicate: typeof command;
  }
}
