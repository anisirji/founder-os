/**
 * ⌘Z guard for the versioned profile and policy (DECISIONS §30: every submission keeps the profile version it was
 * made from; the policy in force when it was sent is its authorization). Undoing the batch that created such a
 * version would silently rewrite that history, so it is refused with a clear message; the owner makes a new change
 * (a new version) instead.
 */
import { and, asc, eq, gt, gte, isNotNull, isNull } from 'drizzle-orm';
import type { UndoGuard } from '../bus/undoGuards';
import { jobApplications } from '../db/schema';
import { jobPolicyVersions, jobSubmissions } from '../db/tables/jobsearch';

const label = (company: string, role: string) => `${company} — ${role}`;

const guard: UndoGuard = (db, rows) => {
  for (const r of rows) {
    // only the batch that CREATED the version matters (versions are append-only rows)
    if (r.before || !r.after) continue;
    if (r.entity === 'job_profile_versions') {
      const version = Number(r.after.version);
      const used = db
        .select({ company: jobApplications.company, role: jobApplications.role })
        .from(jobSubmissions)
        .innerJoin(jobApplications, eq(jobApplications.id, jobSubmissions.applicationId))
        .where(and(isNull(jobSubmissions.deletedAt), eq(jobSubmissions.profileVersion, version)))
        .get();
      if (used)
        return `Cannot undo: profile version ${version} is part of the application to ${label(used.company, used.role)}. Edit the profile again instead (that saves a new version).`;
    }
    if (r.entity === 'job_policy_versions') {
      const version = Number(r.after.version);
      const from = String(r.after.createdAt ?? '');
      // the version stays in force until the next one
      const nextVersion = db
        .select({ createdAt: jobPolicyVersions.createdAt })
        .from(jobPolicyVersions)
        .where(and(isNull(jobPolicyVersions.deletedAt), gt(jobPolicyVersions.version, version)))
        .orderBy(asc(jobPolicyVersions.version))
        .get();
      const sent = db
        .select({
          company: jobApplications.company,
          role: jobApplications.role,
          at: jobSubmissions.attemptedAt,
        })
        .from(jobSubmissions)
        .innerJoin(jobApplications, eq(jobApplications.id, jobSubmissions.applicationId))
        .where(
          and(
            isNull(jobSubmissions.deletedAt),
            isNotNull(jobSubmissions.attemptedAt),
            gte(jobSubmissions.attemptedAt, from),
          ),
        )
        .orderBy(asc(jobSubmissions.attemptedAt))
        .all()
        .find((s) => !nextVersion || (s.at ?? '') < nextVersion.createdAt);
      if (sent)
        return `Cannot undo: policy version ${version} was in force when the application to ${label(sent.company, sent.role)} was submitted. Change the rule again instead (that saves a new version).`;
    }
  }
  return null;
};

export default guard;
