/**
 * `check_action_allowed` (brief §4B/C, DECISIONS §29): the deterministic policy check an agent runs before any
 * external action. Pure reads; the same inputs and records always give the same answer. Unknown salary or
 * location eligibility is NOT assumed to satisfy the policy: it blocks unless the policy explicitly allows it.
 */
import { and, desc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import {
  jobConversations,
  jobDocuments,
  jobMessages,
  jobOpportunities,
  jobSubmissions,
} from '../db/tables/jobsearch';
import { isExcludedEmployer } from './normalize';
import { currentPolicy } from './policy';
import {
  activeClaim,
  getApplication,
  getOpportunity,
  localDay,
  messageResource,
  submissionResource,
} from './records';
import type { ActionCategory, JobCompensation, SearchPreferences } from './types';

export interface CheckContext {
  company?: string | null;
  role?: string | null;
  roleFamily?: string | null;
  seniority?: string | null;
  locationEligibility?: 'eligible' | 'ineligible' | 'unknown' | null;
  remoteMode?: 'remote' | 'hybrid' | 'onsite' | 'unknown' | null;
  compensation?: JobCompensation | null;
  employmentType?: string | null;
  /** reply: scheduling, acknowledgement, documents, answer_question… */
  replyKind?: string | null;
  /** the outgoing message makes a commitment (dates, salary, accepting an offer…) */
  includesCommitment?: boolean | null;
  /** tailoring would use facts that are not in the verified profile */
  usesUnverifiedFacts?: boolean | null;
}

export interface CheckInput {
  category: ActionCategory;
  applicationId?: string | null;
  opportunityId?: string | null;
  conversationId?: string | null;
  agentId?: string | null;
  context?: CheckContext;
}

export interface CheckReason {
  code: string;
  message: string;
}

export interface CheckResult {
  allowed: boolean;
  category: ActionCategory;
  reason: string;
  reasons: CheckReason[];
  usage: { used: number; limit: number | null; day: string };
  policyVersion: number;
  checkedAt: string;
  subject: {
    company: string | null;
    role: string | null;
    applicationId: string | null;
    opportunityId: string | null;
  };
}

const PREF_LIMIT: Partial<Record<ActionCategory, keyof SearchPreferences['limits']>> = {
  submit: 'applicationsPerDay',
  follow_up: 'followUpsPerDay',
  outreach: 'outreachPerDay',
};

function minLimit(a: number | null, b: number | null | undefined): number | null {
  if (a === null) return b ?? null;
  if (b === null || b === undefined) return a;
  return Math.min(a, b);
}

export function usedToday(db: Db, category: ActionCategory, nowIso: string): { used: number; day: string } {
  const day = localDay(db, nowIso);
  const count = (q: { n: number } | undefined) => Number(q?.n ?? 0);
  let used: number;
  if (category === 'search_save') {
    used = count(
      db
        .select({ n: sql<number>`count(*)` })
        .from(jobOpportunities)
        .where(
          and(
            isNull(jobOpportunities.deletedAt),
            gte(jobOpportunities.createdAt, day.start),
            lt(jobOpportunities.createdAt, day.end),
          ),
        )
        .get(),
    );
  } else if (category === 'tailor_draft') {
    used = count(
      db
        .select({ n: sql<number>`count(*)` })
        .from(jobDocuments)
        .where(
          and(
            isNull(jobDocuments.deletedAt),
            gte(jobDocuments.createdAt, day.start),
            lt(jobDocuments.createdAt, day.end),
          ),
        )
        .get(),
    );
  } else if (category === 'submit') {
    used = count(
      db
        .select({ n: sql<number>`count(*)` })
        .from(jobSubmissions)
        .where(
          and(
            isNull(jobSubmissions.deletedAt),
            inArray(jobSubmissions.status, ['attempting', 'confirmed', 'unknown']),
            gte(jobSubmissions.attemptedAt, day.start),
            lt(jobSubmissions.attemptedAt, day.end),
          ),
        )
        .get(),
    );
  } else {
    const at = sql`coalesce(${jobMessages.sentAt}, ${jobMessages.createdAt})`;
    used = count(
      db
        .select({ n: sql<number>`count(*)` })
        .from(jobMessages)
        .where(
          and(
            isNull(jobMessages.deletedAt),
            eq(jobMessages.direction, 'out'),
            eq(jobMessages.category, category),
            inArray(jobMessages.status, ['sending', 'sent', 'unknown']),
            sql`${at} >= ${day.start}`,
            sql`${at} < ${day.end}`,
          ),
        )
        .get(),
    );
  }
  return { used, day: day.date };
}

const lowerIn = (list: readonly string[], v: string) =>
  list.some((x) => x.trim().toLowerCase() === v.trim().toLowerCase());

const DAY_MS = 86_400_000;

export function checkActionAllowed(db: Db, input: CheckInput, nowIso: string): CheckResult {
  const policy = currentPolicy(db);
  const prefs = policy.preferences;
  const perm = policy.permissions[input.category];
  const reasons: CheckReason[] = [];
  const deny = (code: string, message: string) => reasons.push({ code, message });

  // ---- subject (records first, explicit context fills gaps / overrides)
  const app = input.applicationId ? getApplication(db, input.applicationId) : undefined;
  if (input.applicationId && !app) deny('not_found', 'Application not found');
  const opp = getOpportunity(db, input.opportunityId ?? app?.opportunityId);
  if (input.opportunityId && !opp) deny('not_found', 'Opportunity not found');
  const conv = input.conversationId
    ? db.select().from(jobConversations).where(eq(jobConversations.id, input.conversationId)).get()
    : undefined;
  if (input.conversationId && (!conv || conv.deletedAt)) deny('not_found', 'Conversation not found');
  const c = input.context ?? {};
  const s = {
    company: c.company ?? opp?.company ?? app?.company ?? null,
    role: c.role ?? opp?.role ?? app?.role ?? null,
    roleFamily: c.roleFamily ?? opp?.roleFamily ?? null,
    seniority: c.seniority ?? opp?.seniority ?? null,
    locationEligibility: c.locationEligibility ?? opp?.locationEligibility ?? 'unknown',
    remoteMode: c.remoteMode ?? opp?.remoteMode ?? 'unknown',
    compensation: c.compensation !== undefined ? c.compensation : (opp?.compensation ?? null),
    employmentType: c.employmentType ?? opp?.employmentType ?? null,
  };

  // ---- permission + daily limit
  if (!perm.enabled) deny('permission_off', `The "${input.category}" permission is off`);
  const { used, day } = usedToday(db, input.category, nowIso);
  const prefKey = PREF_LIMIT[input.category];
  const limit = minLimit(perm.dailyLimit, prefKey ? prefs.limits[prefKey] : null);
  if (limit !== null && used >= limit) deny('daily_limit', `Daily limit reached (${used}/${limit} today)`);

  // ---- excluded employers (every category)
  if (s.company) {
    const ex = isExcludedEmployer(s.company, prefs.excludedEmployers);
    if (ex) deny('excluded_employer', `${s.company} is an excluded employer (${ex})`);
  }

  const cond = perm.conditions;
  const external = ['submit', 'outreach'].includes(input.category);

  // ---- fit checks for applying / contacting about a role
  if (external) {
    if (s.locationEligibility === 'ineligible') deny('location_ineligible', 'Location is not eligible');
    else if (s.locationEligibility !== 'eligible') {
      if (cond.requireLocationEligible || prefs.unknownLocation !== 'allow')
        deny('location_unknown', 'Location eligibility is unknown; check it first (not assumed)');
    }
    if (cond.requireRemoteExplicit && s.remoteMode !== 'remote')
      deny('remote_not_explicit', 'The posting does not explicitly allow remote work');
    if (prefs.workModes.length && !(prefs.workModes as string[]).includes(s.remoteMode)) {
      if (s.remoteMode === 'unknown') {
        if (prefs.unknownLocation !== 'allow')
          deny('work_mode_unknown', 'Work mode (remote/hybrid/onsite) is unknown');
      } else deny('work_mode', `Work mode ${s.remoteMode} is not in the saved preferences`);
    }
    const families = [prefs.roleFamilies, cond.roleFamilies];
    for (const list of families) {
      if (!list.length) continue;
      if (!s.roleFamily) deny('role_family_unknown', 'Role family is unknown');
      else if (!lowerIn(list, s.roleFamily))
        deny('role_family', `Role family "${s.roleFamily}" is not approved`);
    }
    if (prefs.seniority.length && s.seniority && !lowerIn(prefs.seniority, s.seniority))
      deny('seniority', `Seniority "${s.seniority}" is not in the saved preferences`);
    if (prefs.employmentTypes.length && s.employmentType && !lowerIn(prefs.employmentTypes, s.employmentType))
      deny('employment_type', `Employment type "${s.employmentType}" is not in the saved preferences`);
    compensationCheck(prefs, cond.requireCompensationMet, s.compensation, deny);
  }

  // ---- submit specifics: duplicates, uncertain outcomes, one executor
  if (input.category === 'submit') {
    if (!app) deny('no_application', 'Create the application record (and save materials) before submitting');
    else {
      if (app.submissionStatus === 'submitted') deny('already_submitted', 'Already submitted (confirmed)');
      if (app.submissionStatus === 'unknown')
        deny('outcome_unknown', 'A previous submission outcome is unknown; verify it before retrying');
      if (app.submissionStatus === 'in_progress') {
        const claim = activeClaim(db, submissionResource(app.id), nowIso);
        if (!claim || claim.agentId !== input.agentId)
          deny('in_progress', 'A submission attempt is already in progress');
      }
      if (CLOSED.has(app.stage)) deny('closed', `Application is ${app.stage}`);
      const claim = activeClaim(db, submissionResource(app.id), nowIso);
      if (claim && claim.agentId !== input.agentId)
        deny('claimed', `Claimed by ${claim.agentId} until ${claim.expiresAt}`);
    }
  }

  // ---- messages
  if (['reply', 'follow_up', 'outreach'].includes(input.category)) {
    if (c.includesCommitment && cond.commitmentsNeedOwner)
      deny('commitment', 'The message makes a commitment; the owner must send or approve it');
    const key = conv?.id ?? app?.id ?? opp?.id;
    if (key) {
      const claim = activeClaim(db, messageResource(key), nowIso);
      if (claim && claim.agentId !== input.agentId)
        deny('claimed', `Claimed by ${claim.agentId} until ${claim.expiresAt}`);
    }
  }
  if (input.category === 'reply') {
    if (!conv) deny('no_conversation', 'Reply needs the conversation record');
    else if (conv.status === 'unresolved')
      deny('unresolved_conversation', 'The conversation is not matched to one application yet');
    if (cond.allowedReplyKinds.length) {
      if (!c.replyKind) deny('reply_kind_unknown', 'Say which kind of reply this is');
      else if (!lowerIn(cond.allowedReplyKinds, c.replyKind))
        deny('reply_kind', `Reply kind "${c.replyKind}" is not allowed`);
    }
  }
  if (input.category === 'follow_up')
    followUpCheck(db, prefs, cond.stopOnReply, app?.id, conv?.id, nowIso, deny);

  if (input.category === 'tailor_draft' && cond.requireVerifiedFacts && c.usesUnverifiedFacts)
    deny('unverified_facts', 'Only verified profile facts may be used; ask the owner (Needs You)');

  const allowed = reasons.length === 0;
  return {
    allowed,
    category: input.category,
    reason: allowed ? 'Allowed by the saved policy' : reasons.map((r) => r.message).join('; '),
    reasons,
    usage: { used, limit, day },
    policyVersion: policy.version,
    checkedAt: nowIso,
    subject: {
      company: s.company,
      role: s.role,
      applicationId: app?.id ?? null,
      opportunityId: opp?.id ?? null,
    },
  };
}

const CLOSED = new Set(['rejected', 'withdrawn']);

function compensationCheck(
  prefs: SearchPreferences,
  requireMet: boolean,
  comp: JobCompensation | null,
  deny: (code: string, message: string) => void,
) {
  const p = prefs.compensation;
  const disclosed = !!comp && (comp.min != null || comp.max != null);
  if (!disclosed) {
    if (p.undisclosed !== 'allow')
      deny('compensation_unknown', 'Compensation is undisclosed (not assumed to meet the minimum)');
    return;
  }
  if (!requireMet || p.minimum === null) return;
  if (!comp.currency || !p.currency || comp.currency !== p.currency) {
    deny(
      'compensation_currency',
      `Compensation currency ${comp.currency ?? 'unknown'} differs from ${p.currency ?? 'the saved one'}`,
    );
    return;
  }
  if (comp.period !== p.period) {
    deny('compensation_period', `Compensation is per ${comp.period}, the minimum is per ${p.period}`);
    return;
  }
  if (p.basis === 'fixed' && comp.basis !== 'fixed') {
    deny(
      'compensation_basis',
      'The minimum is fixed salary, but the posting gives total or unclear compensation',
    );
    return;
  }
  // conservative: the bottom of the range must meet the minimum
  const offered = comp.min ?? comp.max!;
  if (offered < p.minimum)
    deny('compensation_low', `Compensation ${offered} ${comp.currency} is below the minimum ${p.minimum}`);
}

function followUpCheck(
  db: Db,
  prefs: SearchPreferences,
  stopOnReply: boolean,
  applicationId: string | undefined,
  conversationId: string | undefined,
  nowIso: string,
  deny: (code: string, message: string) => void,
) {
  if (!applicationId && !conversationId) {
    deny('no_subject', 'Follow-up needs an application or conversation');
    return;
  }
  const convIds = conversationId
    ? [conversationId]
    : db
        .select({ id: jobConversations.id })
        .from(jobConversations)
        .where(and(eq(jobConversations.applicationId, applicationId!), isNull(jobConversations.deletedAt)))
        .all()
        .map((r) => r.id);
  const msgs = convIds.length
    ? db
        .select()
        .from(jobMessages)
        .where(and(inArray(jobMessages.conversationId, convIds), isNull(jobMessages.deletedAt)))
        .orderBy(desc(sql`coalesce(${jobMessages.sentAt}, ${jobMessages.createdAt})`))
        .all()
    : [];
  const at = (m: (typeof msgs)[number]) => m.sentAt ?? m.createdAt;
  const outs = msgs.filter((m) => m.direction === 'out' && ['sending', 'sent', 'unknown'].includes(m.status));
  const followUps = outs.filter((m) => m.category === 'follow_up');
  if (followUps.length >= prefs.followUp.maxFollowUps)
    deny(
      'max_follow_ups',
      `Already sent ${followUps.length} follow-up(s) (max ${prefs.followUp.maxFollowUps})`,
    );
  const lastOut = outs[0];
  const app = applicationId ? getApplication(db, applicationId) : undefined;
  const lastContact = lastOut ? at(lastOut) : (app?.submittedAt ?? null);
  const wait = followUps.length ? prefs.followUp.minDaysBetween : prefs.followUp.firstAfterDays;
  if (lastContact && Date.parse(nowIso) - Date.parse(lastContact) < wait * DAY_MS)
    deny('too_soon', `Wait ${wait} day(s) after the last contact (${lastContact.slice(0, 10)})`);
  if (stopOnReply && lastOut) {
    const replied = msgs.some((m) => m.direction === 'in' && at(m) > at(lastOut));
    if (replied) deny('they_replied', 'They replied after the last message; answer instead of following up');
  }
  if (app && CLOSED.has(app.stage)) deny('closed', `Application is ${app.stage}`);
}

/** Today's use of every action category against its effective daily limit. */
export function usageToday(
  db: Db,
  nowIso: string,
): Record<ActionCategory, { used: number; limit: number | null; enabled: boolean }> {
  const policy = currentPolicy(db);
  const out = {} as Record<ActionCategory, { used: number; limit: number | null; enabled: boolean }>;
  for (const c of Object.keys(policy.permissions) as ActionCategory[]) {
    const prefKey = PREF_LIMIT[c];
    out[c] = {
      used: usedToday(db, c, nowIso).used,
      limit: minLimit(policy.permissions[c].dailyLimit, prefKey ? policy.preferences.limits[prefKey] : null),
      enabled: policy.permissions[c].enabled,
    };
  }
  return out;
}
