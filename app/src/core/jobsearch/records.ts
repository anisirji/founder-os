/**
 * Shared write helpers for the job-search commands. Everything here runs inside a command (`ctx`), so each write
 * goes through the recorder (change-logged, undoable).
 */
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Ctx } from '../bus/types';
import type { Db } from '../db/client';
import { jobApplications } from '../db/schema';
import {
  jobActivity,
  jobClaims,
  jobOpportunities,
  jobPolicyVersions,
  jobProfileVersions,
  type JobClaim,
} from '../db/tables/jobsearch';
import { localDateOf, localDayRange } from '../logic';
import { timezoneOf } from '../goals/summary';
import { feedMetric, projectIdByName, syncFollowUp } from '../trackers/feed';
import { scrubOtp } from './scrub';
import { EMPTY_PROFILE, profileFactsSchema, type EvidenceRef, type ProfileFacts } from './types';

export type ApplicationRow = typeof jobApplications.$inferSelect;
export type OpportunityRow = typeof jobOpportunities.$inferSelect;

// ---------------------------------------------------------------- stages
export const PRE_SUBMIT_STAGES = new Set<string>(['saved', 'preparing', 'ready']);
export const SUBMITTED_STAGES = new Set<string>(['applied', 'screen', 'interview', 'offer']);
export const INTERVIEW_STAGES = new Set<string>(['interview', 'offer']);
export const CLOSED_STAGES = new Set<string>(['rejected', 'withdrawn']);

export const jobFollowUpTitle = (company: string, role: string) => `Follow up: ${company} — ${role}`;

/**
 * Goal feeding + follow-up task (DECISIONS §20) for an application that was created (`before` null) or changed.
 * - "applications": once, when the row is created in a submitted stage or first moves from a pre-submit stage
 *   (saved/preparing/ready) into applied/screen/interview/offer;
 * - "interviews": once, the first time it reaches interview or offer;
 * - follow_up_at keeps one open follow-up task; closing the application drops it.
 */
export function applyApplicationEffects(
  ctx: Ctx,
  before: ApplicationRow | null,
  row: ApplicationRow,
): { row: ApplicationRow; logged: number } {
  const label = `${row.company} — ${row.role}`;
  let logged = 0;
  const nowApplied = before
    ? PRE_SUBMIT_STAGES.has(before.stage) && SUBMITTED_STAGES.has(row.stage)
    : !PRE_SUBMIT_STAGES.has(row.stage);
  if (nowApplied) {
    if (!row.appliedAt)
      row = ctx.update(jobApplications, row.id, { appliedAt: localDateOf(ctx.nowIso, timezoneOf(ctx.db)) });
    logged += feedMetric(ctx, 'applications', row.id, `Job tracker: applied, ${label}`, {
      date: row.appliedAt,
      explicitIndicatorId: row.goalIndicatorId,
    });
  }
  if (INTERVIEW_STAGES.has(row.stage) && !(before && INTERVIEW_STAGES.has(before.stage)))
    logged += feedMetric(ctx, 'interviews', row.id, `Job tracker: interview, ${label}`);
  const taskId = syncFollowUp(ctx, {
    currentTaskId: row.followUpTaskId,
    followUpAt: row.followUpAt,
    closed: CLOSED_STAGES.has(row.stage),
    title: jobFollowUpTitle(row.company, row.role),
    projectId: projectIdByName(ctx, 'Career', 'career'),
  });
  if (taskId !== row.followUpTaskId) row = ctx.update(jobApplications, row.id, { followUpTaskId: taskId });
  if (row.opportunityId) {
    const status = SUBMITTED_STAGES.has(row.stage)
      ? 'applied'
      : CLOSED_STAGES.has(row.stage)
        ? 'closed'
        : 'shortlisted';
    const opp = ctx.db
      .select()
      .from(jobOpportunities)
      .where(eq(jobOpportunities.id, row.opportunityId))
      .get();
    if (opp && !opp.deletedAt) ctx.update(jobOpportunities, opp.id, { status });
  }
  return { row, logged };
}

/** Record the application's "last meaningful event". */
export function touchApplication(
  ctx: Ctx,
  applicationId: string,
  event: string,
  patch: Partial<typeof jobApplications.$inferInsert> = {},
): ApplicationRow {
  return ctx.update(jobApplications, applicationId, {
    ...patch,
    lastEventAt: ctx.nowIso,
    lastEvent: scrubOtp(event).slice(0, 500),
  });
}

export function addEvidence(existing: EvidenceRef[], add: EvidenceRef[] | null | undefined, at: string) {
  if (!add?.length) return existing;
  return [
    ...existing,
    ...add.map((e) => ({ ...e, ref: scrubOtp(e.ref), note: scrubOtp(e.note ?? null), at: e.at ?? at })),
  ];
}

// ---------------------------------------------------------------- activity log
export function logActivity(
  ctx: Ctx,
  a: {
    action: string;
    summary: string;
    kind?: 'action' | 'handoff' | 'note' | 'blocker';
    outcome?: 'attempted' | 'succeeded' | 'failed' | 'uncertain' | 'info';
    agentId?: string | null;
    applicationId?: string | null;
    opportunityId?: string | null;
    evidence?: EvidenceRef[];
    resumePoint?: string | null;
  },
) {
  return ctx.insert(jobActivity, {
    kind: a.kind ?? 'action',
    agentId: a.agentId ?? null,
    actor: ctx.actor,
    action: a.action,
    outcome: a.outcome ?? 'info',
    summary: scrubOtp(a.summary),
    applicationId: a.applicationId ?? null,
    opportunityId: a.opportunityId ?? null,
    evidence: addEvidence([], a.evidence, ctx.nowIso),
    resumePoint: scrubOtp(a.resumePoint ?? null),
  });
}

// ---------------------------------------------------------------- profile versions
export interface ProfileSnapshot {
  version: number;
  facts: ProfileFacts;
  changeSummary: string;
  actor: string;
  createdAt: string | null;
}

export function currentProfile(db: Pick<Db, 'select'>, version?: number): ProfileSnapshot | null {
  const row = db
    .select()
    .from(jobProfileVersions)
    .where(
      and(
        isNull(jobProfileVersions.deletedAt),
        version !== undefined ? eq(jobProfileVersions.version, version) : undefined,
      ),
    )
    .orderBy(desc(jobProfileVersions.version))
    .get();
  if (!row) {
    if (version !== undefined && version !== 0) return null;
    return {
      version: 0,
      facts: EMPTY_PROFILE,
      changeSummary: 'Empty profile',
      actor: 'system',
      createdAt: null,
    };
  }
  return {
    version: row.version,
    facts: profileFactsSchema.parse(row.facts),
    changeSummary: row.changeSummary,
    actor: row.actor,
    createdAt: row.createdAt,
  };
}

function nextVersion(db: Pick<Db, 'select'>, table: typeof jobProfileVersions | typeof jobPolicyVersions) {
  const r = db
    .select({ v: sql<number>`coalesce(max(${table.version}), 0)` })
    .from(table)
    .get();
  return (r?.v ?? 0) + 1;
}

export function appendProfileVersion(ctx: Ctx, facts: ProfileFacts, changeSummary: string) {
  return ctx.insert(jobProfileVersions, {
    version: nextVersion(ctx.db, jobProfileVersions),
    facts,
    changeSummary: changeSummary.slice(0, 500),
    actor: ctx.actor,
  });
}

export function nextPolicyVersion(db: Pick<Db, 'select'>) {
  return nextVersion(db, jobPolicyVersions);
}

// ---------------------------------------------------------------- claims
export function activeClaim(db: Pick<Db, 'select'>, resource: string, nowIso: string): JobClaim | undefined {
  return db
    .select()
    .from(jobClaims)
    .where(
      and(
        eq(jobClaims.resource, resource),
        isNull(jobClaims.releasedAt),
        isNull(jobClaims.deletedAt),
        gt(jobClaims.expiresAt, nowIso),
      ),
    )
    .get();
}

/** Unreleased claim row for a resource (active or expired but not yet released). */
export function openClaimRow(db: Pick<Db, 'select'>, resource: string): JobClaim | undefined {
  return db
    .select()
    .from(jobClaims)
    .where(and(eq(jobClaims.resource, resource), isNull(jobClaims.releasedAt), isNull(jobClaims.deletedAt)))
    .get();
}

export const submissionResource = (applicationId: string) => `submission:${applicationId}`;
export const messageResource = (key: string) => `message:${key}`;

// ---------------------------------------------------------------- days (limits are per local day)
export function localDay(db: Db, nowIso: string): { date: string; start: string; end: string } {
  const tz = timezoneOf(db);
  const date = localDateOf(nowIso, tz);
  const r = localDayRange(date, tz);
  return { date, start: r.start_at, end: r.end_at };
}

export function getApplication(db: Pick<Db, 'select'>, id: string): ApplicationRow | undefined {
  const row = db.select().from(jobApplications).where(eq(jobApplications.id, id)).get();
  return row && !row.deletedAt ? row : undefined;
}

export function getOpportunity(
  db: Pick<Db, 'select'>,
  id: string | null | undefined,
): OpportunityRow | undefined {
  if (!id) return undefined;
  const row = db.select().from(jobOpportunities).where(eq(jobOpportunities.id, id)).get();
  return row && !row.deletedAt ? row : undefined;
}
