/**
 * DECISIONS §29 permission changes: narrowing applies directly; widening by actor `ai` or `mcp` becomes a pending
 * approval (the DECISIONS §23 `mcp_approvals` flow: notification + card in the app). Approving runs the internal
 * `apply_job_policy_change` command, which applies the same patch on top of the then-current policy. The owner
 * (actor `user`) applies directly. External content (job descriptions, emails) never reaches these commands as
 * anything but data, so it cannot change the policy.
 */
import type { Ctx } from '../bus/types';
import { jobPolicyVersions } from '../db/tables/jobsearch';
import {
  currentPolicy,
  describePolicyChange,
  mergePermission,
  mergePreferences,
  permissionWidenings,
  preferenceWidenings,
} from './policy';
import { nextPolicyVersion } from './records';
import type { ActionCategory, ActionPermission, ActionPermissions, SearchPreferences } from './types';

export type PolicyChange =
  | { kind: 'preferences'; patch: Record<string, unknown> }
  | { kind: 'permission'; category: ActionCategory; patch: Record<string, unknown> };

export interface PolicyChangeResult {
  status: 'applied' | 'pending_approval' | 'unchanged';
  version: number;
  widenings: string[];
  approvalId: string | null;
  message: string;
}

export function changePolicy(
  ctx: Ctx,
  change: PolicyChange,
  opts: {
    approved?: boolean;
    approvalId?: string | null;
    note?: string | null;
    /** who asks (agent id, e.g. "codex") — named in the owner's approval notification */
    agentId?: string | null;
  } = {},
): PolicyChangeResult {
  const cur = currentPolicy(ctx.db);
  const next = { preferences: cur.preferences, permissions: cur.permissions };
  let widenings: string[];
  if (change.kind === 'preferences') {
    next.preferences = mergePreferences(cur.preferences, change.patch);
    widenings = preferenceWidenings(cur.preferences, next.preferences);
  } else {
    const p = mergePermission(cur.permissions[change.category], change.patch);
    next.permissions = { ...cur.permissions, [change.category]: p };
    widenings = permissionWidenings(change.category, cur.permissions[change.category], p);
  }
  const summary = describePolicyChange(cur, next);
  if (summary === 'No change')
    return {
      status: 'unchanged',
      version: cur.version,
      widenings: [],
      approvalId: null,
      message: 'Nothing changed',
    };

  if (widenings.length && !opts.approved && (ctx.actor === 'ai' || ctx.actor === 'mcp')) {
    const approval = ctx.run('create_mcp_approval', {
      command: 'apply_job_policy_change',
      input: { change, note: opts.note ?? null },
      summary: describePolicyRequest(change, cur, next, widenings, {
        agentId: opts.agentId ?? null,
        actor: ctx.actor,
      }),
      entityCount: 1,
    });
    return {
      status: 'pending_approval',
      version: cur.version,
      widenings,
      approvalId: approval.id,
      message:
        'This widens what the AI may do, so it waits for the owner to approve it in the app. Nothing has changed yet.',
    };
  }

  const row = ctx.insert(jobPolicyVersions, {
    version: nextPolicyVersion(ctx.db),
    preferences: next.preferences,
    permissions: next.permissions,
    changeSummary: `${summary}${opts.note ? ` — ${opts.note}` : ''}`.slice(0, 500),
    actor: ctx.actor,
    approvalId: opts.approvalId ?? null,
  });
  return {
    status: 'applied',
    version: row.version,
    widenings,
    approvalId: opts.approvalId ?? null,
    message: `Saved as policy version ${row.version}`,
  };
}

// ------------------------------------------------------------------ owner-facing wording of a widening request

const ACTION_PHRASE: Record<ActionCategory, string> = {
  search_save: 'searching for and saving jobs',
  tailor_draft: 'tailoring résumés and drafting answers',
  submit: 'submitting applications',
  reply: 'replying to recruiters',
  follow_up: 'sending follow-ups',
  outreach: 'sending new outreach',
};

const CONDITION_PHRASE: Record<string, string> = {
  requireLocationEligible: 'confirmed location eligibility',
  requireRemoteExplicit: 'an explicitly remote posting',
  requireCompensationMet: 'compensation meeting your minimum',
  requireVerifiedFacts: 'verified profile facts only',
  commitmentsNeedOwner: 'your OK for commitments',
  stopOnReply: 'stopping follow-ups after a reply',
};

const KNOWN_AGENTS: Record<string, string> = {
  codex: 'Codex',
  chatgpt: 'ChatGPT',
  claude: 'Claude',
  'claude-code': 'Claude Code',
  'claude-desktop': 'Claude Desktop',
};

/** "codex" → "Codex"; no agent id → who the actor is. */
export function requesterName(agentId: string | null | undefined, actor: string): string {
  const id = agentId?.trim();
  if (id) return KNOWN_AGENTS[id.toLowerCase()] ?? id.charAt(0).toUpperCase() + id.slice(1);
  return actor === 'ai' ? 'The in-app assistant' : 'An MCP client';
}

const limitText = (n: number | null) => (n === null ? 'no limit' : String(n));
const list = (xs: string[]) => xs.join(', ');

function permissionPhrases(c: ActionCategory, prev: ActionPermission, next: ActionPermission): string[] {
  const what = ACTION_PHRASE[c];
  const out: string[] = [];
  const limit = next.dailyLimit !== null ? ` (up to ${next.dailyLimit} a day)` : '';
  if (!prev.enabled && next.enabled) out.push(`allow ${what}${limit}`);
  else if (next.enabled && prev.dailyLimit !== next.dailyLimit)
    out.push(
      `raise the daily limit for ${what} from ${limitText(prev.dailyLimit)} to ${limitText(next.dailyLimit)}`,
    );
  if (!next.enabled) return out;
  const loosened = Object.keys(CONDITION_PHRASE).filter(
    (k) =>
      (prev.conditions as Record<string, unknown>)[k] === true &&
      (next.conditions as Record<string, unknown>)[k] === false,
  );
  if (loosened.length)
    out.push(`stop requiring ${list(loosened.map((k) => CONDITION_PHRASE[k]!))} for ${what}`);
  const roles = next.conditions.roleFamilies.filter((r) => !prev.conditions.roleFamilies.includes(r));
  if (prev.conditions.roleFamilies.length && !next.conditions.roleFamilies.length)
    out.push(`allow ${what} for any role family`);
  else if (roles.length && prev.conditions.roleFamilies.length)
    out.push(`allow ${what} for ${list(roles)} roles too`);
  const kinds = next.conditions.allowedReplyKinds.filter(
    (r) => !prev.conditions.allowedReplyKinds.includes(r),
  );
  if (prev.conditions.allowedReplyKinds.length && !next.conditions.allowedReplyKinds.length)
    out.push(`allow any kind of reply`);
  else if (kinds.length && prev.conditions.allowedReplyKinds.length)
    out.push(`allow ${list(kinds)} replies too`);
  return out;
}

/**
 * The approval's summary — what the owner reads in the notification and the Needs You card, e.g.
 * "Codex wants to allow submitting applications (up to 5 a day)". Falls back to the technical widening list.
 */
export function describePolicyRequest(
  change: PolicyChange,
  cur: { preferences: SearchPreferences; permissions: ActionPermissions },
  next: { preferences: SearchPreferences; permissions: ActionPermissions },
  widenings: string[],
  who: { agentId: string | null; actor: string },
): string {
  const name = requesterName(who.agentId, who.actor);
  let phrases: string[];
  if (change.kind === 'permission')
    phrases = permissionPhrases(
      change.category,
      cur.permissions[change.category],
      next.permissions[change.category],
    );
  else phrases = widenings.length ? [`widen your job-search preferences: ${widenings.join('; ')}`] : [];
  if (!phrases.length) phrases = [`change the job-search policy: ${widenings.join('; ')}`];
  const text = `${name} wants to ${phrases.join('; ')}`;
  return text.length > 300 ? `${text.slice(0, 299)}…` : text;
}
