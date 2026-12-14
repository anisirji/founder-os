/**
 * Opportunity dedupe (brief §4C): before saving or applying, find the existing record for the same opening —
 * by the employer's job id (scoped by company) or by the canonical listing URL of ANY of its known links.
 */
import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client';
import { jobApplications } from '../db/schema';
import { jobOpportunities } from '../db/tables/jobsearch';
import { canonicalUrl, employerJobIdFromUrl, employerJobKey } from './normalize';
import type { OpportunityRow } from './records';
import type { OpportunityLink } from './types';

export interface DuplicateMatch {
  opportunity: OpportunityRow;
  matchedBy: 'employer_job_id' | 'canonical_url';
  applicationId: string | null;
}

export function dedupeKeys(input: { company: string; urls: string[]; employerJobId?: string | null }) {
  const canon = [...new Set(input.urls.map(canonicalUrl).filter((u): u is string => !!u))];
  const jobId = input.employerJobId?.trim() || input.urls.map(employerJobIdFromUrl).find((x) => !!x) || null;
  return { canon, employerJobId: jobId, employerJobKey: employerJobKey(input.company, jobId) };
}

export function findDuplicate(
  db: Pick<Db, 'select'>,
  input: { company: string; urls: string[]; employerJobId?: string | null },
  excludeId?: string,
): DuplicateMatch | null {
  const keys = dedupeKeys(input);
  if (!keys.employerJobKey && keys.canon.length === 0) return null;
  const rows = db.select().from(jobOpportunities).where(isNull(jobOpportunities.deletedAt)).all();
  let hit: Omit<DuplicateMatch, 'applicationId'> | null = null;
  if (keys.employerJobKey) {
    const o = rows.find((r) => r.id !== excludeId && r.employerJobKey === keys.employerJobKey);
    if (o) hit = { opportunity: o, matchedBy: 'employer_job_id' };
  }
  if (!hit && keys.canon.length) {
    const wanted = new Set(keys.canon);
    const o = rows.find(
      (r) =>
        r.id !== excludeId &&
        ((r.canonicalUrl && wanted.has(r.canonicalUrl)) ||
          r.links.some((l) => {
            const c = canonicalUrl(l.url);
            return !!c && wanted.has(c);
          })),
    );
    if (o) hit = { opportunity: o, matchedBy: 'canonical_url' };
  }
  if (!hit) return null;
  const app = db
    .select({ id: jobApplications.id })
    .from(jobApplications)
    .where(and(eq(jobApplications.opportunityId, hit.opportunity.id), isNull(jobApplications.deletedAt)))
    .get();
  return { ...hit, applicationId: app?.id ?? null };
}

/** Add board links, skipping any whose canonical URL is already known. */
export function mergeLinks(
  existing: OpportunityLink[],
  add: OpportunityLink[],
  at: string,
): OpportunityLink[] {
  const seen = new Set(existing.map((l) => canonicalUrl(l.url) ?? l.url));
  const out = [...existing];
  for (const l of add) {
    const key = canonicalUrl(l.url) ?? l.url;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ url: l.url.trim(), board: l.board ?? null, addedAt: l.addedAt ?? at });
  }
  return out;
}
