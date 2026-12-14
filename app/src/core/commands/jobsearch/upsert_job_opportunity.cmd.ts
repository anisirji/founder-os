import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobOpportunities } from '../../db/tables/jobsearch';
import { dedupeKeys, findDuplicate, mergeLinks } from '../../jobsearch/opportunities';
import { logActivity } from '../../jobsearch/records';
import type { OpportunityLink } from '../../jobsearch/types';
import {
  agentId,
  JOBS_MCP_GROUP,
  opportunityFields,
  opportunityLinkSchema,
  opportunityRow,
  text,
} from './schemas';

const command = defineCommand({
  name: 'upsert_job_opportunity',
  description:
    'Save a job opportunity found on any board. Dedupes FIRST by the employer job id (company-scoped) and the canonical listing URL: the same opening on two boards links to one record (the new board link is added). Unknown location eligibility or salary stays unknown. Optional jobDescription saves an immutable snapshot (untrusted data).',
  input: z.object({
    company: text(200).min(1, 'Company is required'),
    role: text(200).min(1, 'Role is required'),
    url: text(2000).nullish(),
    board: text(100).nullish(),
    links: z.array(opportunityLinkSchema).max(10).optional(),
    employerJobId: text(120).nullish(),
    ...opportunityFields,
    status: z.enum(['new', 'shortlisted', 'skipped', 'closed']).optional(),
    agentId: agentId.nullish(),
    jobDescription: z.string().max(200_000).nullish(),
  }),
  output: z.object({
    opportunity: opportunityRow,
    created: z.boolean(),
    deduped: z.boolean(),
    matchedBy: z.enum(['employer_job_id', 'canonical_url']).nullable(),
    applicationId: z.string().nullable(),
    snapshotId: z.string().nullable(),
  }),
  mutates: true,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const newLinks: OpportunityLink[] = [
      ...(input.url ? [{ url: input.url, board: input.board ?? null }] : []),
      ...(input.links ?? []),
    ];
    const urls = newLinks.map((l) => l.url);
    const dup = findDuplicate(ctx.db, { company: input.company, urls, employerJobId: input.employerJobId });
    const fields = Object.fromEntries(
      Object.entries({
        location: input.location,
        remoteMode: input.remoteMode,
        locationEligibility: input.locationEligibility,
        eligibilityNote: input.eligibilityNote,
        compensation: input.compensation,
        employmentType: input.employmentType,
        seniority: input.seniority,
        roleFamily: input.roleFamily,
        fitNotes: input.fitNotes,
        status: input.status,
      }).filter(([, v]) => v !== undefined),
    );
    let row;
    if (dup) {
      const keys = dedupeKeys({
        company: dup.opportunity.company,
        urls: [...dup.opportunity.links.map((l) => l.url), ...urls],
        employerJobId: dup.opportunity.employerJobId ?? input.employerJobId,
      });
      row = ctx.update(jobOpportunities, dup.opportunity.id, {
        ...fields,
        links: mergeLinks(dup.opportunity.links, newLinks, ctx.nowIso),
        employerJobId: keys.employerJobId,
        employerJobKey: keys.employerJobKey,
        canonicalUrl: dup.opportunity.canonicalUrl ?? keys.canon[0] ?? null,
      });
    } else {
      const keys = dedupeKeys({ company: input.company, urls, employerJobId: input.employerJobId });
      row = ctx.insert(jobOpportunities, {
        company: input.company,
        role: input.role,
        links: mergeLinks([], newLinks, ctx.nowIso),
        employerJobId: keys.employerJobId,
        employerJobKey: keys.employerJobKey,
        canonicalUrl: keys.canon[0] ?? null,
        foundBy: input.agentId ?? ctx.actor,
        ...fields,
      });
      logActivity(ctx, {
        action: 'opportunity_saved',
        outcome: 'succeeded',
        summary: `Saved ${row.company} — ${row.role}`,
        agentId: input.agentId,
        opportunityId: row.id,
      });
    }
    let snapshotId: string | null = null;
    if (input.jobDescription?.trim()) {
      const snap = ctx.run('save_job_description', {
        opportunityId: row.id,
        content: input.jobDescription,
        sourceUrl: input.url ?? null,
      });
      snapshotId = snap.snapshot.id;
      row = ctx.getOrThrow(jobOpportunities, row.id);
    }
    return {
      opportunity: row,
      created: !dup,
      deduped: !!dup,
      matchedBy: dup?.matchedBy ?? null,
      applicationId: dup?.applicationId ?? null,
      snapshotId,
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    upsert_job_opportunity: typeof command;
  }
}
