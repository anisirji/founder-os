import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobApplications } from '../../db/schema';
import { jobOpportunities } from '../../db/tables/jobsearch';
import { dedupeKeys, findDuplicate, mergeLinks } from '../../jobsearch/opportunities';
import { JOBS_MCP_GROUP, opportunityFields, opportunityLinkSchema, opportunityRow, text } from './schemas';

const command = defineCommand({
  name: 'update_job_opportunity',
  description:
    'Change an opportunity (location eligibility after checking, compensation, fit notes, status, extra board links, employer job id…). Only the fields given change.',
  input: z.object({
    id: z.string().min(1),
    company: text(200).min(1).optional(),
    role: text(200).min(1).optional(),
    addLinks: z.array(opportunityLinkSchema).max(10).optional(),
    employerJobId: text(120).nullish(),
    ...opportunityFields,
    status: z.enum(['new', 'shortlisted', 'skipped', 'applied', 'closed']).optional(),
  }),
  output: opportunityRow,
  mutates: true,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const before = ctx.getOrThrow(jobOpportunities, input.id);
    const { id, addLinks, company, role, employerJobId, ...rest } = input;
    const patch: Record<string, unknown> = Object.fromEntries(
      Object.entries(rest).filter(([, v]) => v !== undefined),
    );
    const links = addLinks?.length ? mergeLinks(before.links, addLinks, ctx.nowIso) : before.links;
    const nextCompany = company ?? before.company;
    const keys = dedupeKeys({
      company: nextCompany,
      urls: links.map((l) => l.url),
      employerJobId: employerJobId !== undefined ? employerJobId : before.employerJobId,
    });
    const dup = findDuplicate(
      ctx.db,
      { company: nextCompany, urls: links.map((l) => l.url), employerJobId: keys.employerJobId },
      id,
    );
    if (dup)
      throw new CommandError(
        'conflict',
        `This is the same opening as opportunity ${dup.opportunity.id} (${dup.opportunity.company} — ${dup.opportunity.role})`,
      );
    const row = ctx.update(jobOpportunities, id, {
      ...patch,
      ...(company !== undefined ? { company } : {}),
      ...(role !== undefined ? { role } : {}),
      links,
      employerJobId: keys.employerJobId,
      employerJobKey: keys.employerJobKey,
      canonicalUrl: before.canonicalUrl ?? keys.canon[0] ?? null,
    });
    if (company !== undefined || role !== undefined || addLinks?.length) {
      const app = ctx.db
        .select()
        .from(jobApplications)
        .where(and(eq(jobApplications.opportunityId, id), isNull(jobApplications.deletedAt)))
        .get();
      if (app)
        ctx.update(jobApplications, app.id, {
          company: row.company,
          role: row.role,
          link: app.link ?? row.links[0]?.url ?? null,
        });
    }
    return row;
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    update_job_opportunity: typeof command;
  }
}
