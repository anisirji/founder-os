/**
 * Search preferences + action permissions (brief §4A/B, DECISIONS §29). Both live in one versioned policy
 * document (`job_policy_versions`); version 0 is the built-in default (nothing saved yet).
 *
 * Widening vs narrowing: a change that lets the AI do MORE (new action category, higher limits, looser
 * conditions, removed exclusions, more acceptable roles/locations, laxer handling of unknowns) is "widening" and,
 * when it comes from the AI or an MCP client, waits for the owner's approval. Narrowing applies at once.
 */
import { desc, isNull } from 'drizzle-orm';
import type { Db } from '../db/client';
import { jobPolicyVersions } from '../db/tables/jobsearch';
import {
  ACTION_CATEGORIES,
  actionPermissionSchema,
  DEFAULT_PERMISSIONS,
  DEFAULT_PREFERENCES,
  searchPreferencesSchema,
  UNKNOWN_HANDLING,
  type ActionCategory,
  type ActionPermission,
  type ActionPermissions,
  type SearchPreferences,
} from './types';

export interface PolicySnapshot {
  version: number;
  preferences: SearchPreferences;
  permissions: ActionPermissions;
  changeSummary: string;
  actor: string;
  createdAt: string | null;
}

export function currentPolicy(db: Pick<Db, 'select'>): PolicySnapshot {
  const row = db
    .select()
    .from(jobPolicyVersions)
    .where(isNull(jobPolicyVersions.deletedAt))
    .orderBy(desc(jobPolicyVersions.version))
    .get();
  if (!row)
    return {
      version: 0,
      preferences: DEFAULT_PREFERENCES,
      permissions: DEFAULT_PERMISSIONS,
      changeSummary: 'Defaults (nothing saved yet)',
      actor: 'system',
      createdAt: null,
    };
  return {
    version: row.version,
    // re-parse so documents saved by an older version gain new defaults
    preferences: searchPreferencesSchema.parse(row.preferences),
    permissions: normalizePermissions(row.permissions),
    changeSummary: row.changeSummary,
    actor: row.actor,
    createdAt: row.createdAt,
  };
}

export function normalizePermissions(p: Partial<Record<ActionCategory, unknown>>): ActionPermissions {
  const out = {} as ActionPermissions;
  for (const c of ACTION_CATEGORIES)
    out[c] = p[c] ? actionPermissionSchema.parse(p[c]) : DEFAULT_PERMISSIONS[c];
  return out;
}

const NESTED_PREF_KEYS = ['compensation', 'hourOverlap', 'limits', 'followUp'] as const;

/** Patch semantics: top-level keys replace, the nested objects (compensation, limits…) merge one level. */
export function mergePreferences(
  current: SearchPreferences,
  patch: Record<string, unknown>,
): SearchPreferences {
  const next: Record<string, unknown> = { ...current };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if ((NESTED_PREF_KEYS as readonly string[]).includes(k) && v && typeof v === 'object')
      next[k] = { ...(current[k as keyof SearchPreferences] as object), ...(v as object) };
    else next[k] = v;
  }
  return searchPreferencesSchema.parse(next);
}

export function mergePermission(current: ActionPermission, patch: Record<string, unknown>): ActionPermission {
  const next: Record<string, unknown> = { ...current };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (k === 'conditions' && v && typeof v === 'object') next.conditions = { ...current.conditions, ...v };
    else next[k] = v;
  }
  return actionPermissionSchema.parse(next);
}

// ---------------------------------------------------------------- widening detection
const lower = (xs: readonly string[]) => xs.map((x) => x.trim().toLowerCase());

/** An "acceptance" list where empty means "any": does `next` accept something `prev` did not? */
function acceptsMore(prev: readonly string[], next: readonly string[]): string[] {
  if (prev.length === 0) return [];
  if (next.length === 0) return ['any'];
  const p = new Set(lower(prev));
  return next.filter((x) => !p.has(x.trim().toLowerCase()));
}

/** A limit where null means "no limit": is `next` looser? */
const higherLimit = (prev: number | null, next: number | null) =>
  prev !== null && (next === null || next > prev);

const unknownRank = (h: (typeof UNKNOWN_HANDLING)[number]) => UNKNOWN_HANDLING.indexOf(h);

export function preferenceWidenings(prev: SearchPreferences, next: SearchPreferences): string[] {
  const out: string[] = [];
  const lists = [
    ['roleFamilies', 'role families'],
    ['seniority', 'seniority levels'],
    ['locations', 'locations'],
    ['workModes', 'work modes'],
    ['employmentTypes', 'employment types'],
  ] as const;
  for (const [key, label] of lists) {
    const more = acceptsMore(prev[key], next[key]);
    if (more.length) out.push(`${label}: now also ${more.join(', ')}`);
  }
  const removed = lower(prev.excludedEmployers).filter((x) => !lower(next.excludedEmployers).includes(x));
  if (removed.length) out.push(`excluded employers removed: ${removed.join(', ')}`);
  const pc = prev.compensation;
  const nc = next.compensation;
  if (pc.minimum !== null) {
    if (nc.minimum === null) out.push('minimum compensation removed');
    else if (nc.currency !== pc.currency || nc.period !== pc.period)
      out.push(
        `minimum compensation currency/period changed (${pc.currency}/${pc.period} → ${nc.currency}/${nc.period})`,
      );
    else if (nc.minimum < pc.minimum) out.push(`minimum compensation lowered ${pc.minimum} → ${nc.minimum}`);
    if (pc.basis === 'fixed' && nc.basis === 'total')
      out.push('minimum now counts total instead of fixed pay');
  }
  if (unknownRank(nc.undisclosed) > unknownRank(pc.undisclosed))
    out.push(`undisclosed compensation: ${pc.undisclosed} → ${nc.undisclosed}`);
  if (unknownRank(next.unknownLocation) > unknownRank(prev.unknownLocation))
    out.push(`unknown location eligibility: ${prev.unknownLocation} → ${next.unknownLocation}`);
  const po = prev.hourOverlap.minHours;
  const no = next.hourOverlap.minHours;
  if (po !== null && (no === null || no < po))
    out.push(`working-hour overlap lowered ${po} → ${no ?? 'none'}`);
  for (const k of ['applicationsPerDay', 'followUpsPerDay', 'outreachPerDay'] as const)
    if (higherLimit(prev.limits[k], next.limits[k]))
      out.push(`${k} raised ${prev.limits[k]} → ${next.limits[k] ?? 'no limit'}`);
  if (next.followUp.maxFollowUps > prev.followUp.maxFollowUps)
    out.push(`max follow-ups raised ${prev.followUp.maxFollowUps} → ${next.followUp.maxFollowUps}`);
  if (next.followUp.firstAfterDays < prev.followUp.firstAfterDays)
    out.push(
      `first follow-up sooner (${prev.followUp.firstAfterDays} → ${next.followUp.firstAfterDays} days)`,
    );
  if (next.followUp.minDaysBetween < prev.followUp.minDaysBetween)
    out.push(
      `follow-ups closer together (${prev.followUp.minDaysBetween} → ${next.followUp.minDaysBetween} days)`,
    );
  return out;
}

export function permissionWidenings(
  category: ActionCategory,
  prev: ActionPermission,
  next: ActionPermission,
): string[] {
  const out: string[] = [];
  const label = category.replace('_', '/');
  if (!prev.enabled && next.enabled) out.push(`${label}: turned on`);
  if (!next.enabled) return out;
  if (higherLimit(prev.dailyLimit, next.dailyLimit))
    out.push(`${label}: daily limit raised ${prev.dailyLimit} → ${next.dailyLimit ?? 'no limit'}`);
  const pc = prev.conditions;
  const nc = next.conditions;
  const loosened = (
    [
      'requireLocationEligible',
      'requireRemoteExplicit',
      'requireCompensationMet',
      'requireVerifiedFacts',
      'commitmentsNeedOwner',
      'stopOnReply',
    ] as const
  ).filter((k) => pc[k] && !nc[k]);
  for (const k of loosened) out.push(`${label}: ${k} turned off`);
  const roles = acceptsMore(pc.roleFamilies, nc.roleFamilies);
  if (roles.length) out.push(`${label}: role families now also ${roles.join(', ')}`);
  const kinds = acceptsMore(pc.allowedReplyKinds, nc.allowedReplyKinds);
  if (kinds.length) out.push(`${label}: reply kinds now also ${kinds.join(', ')}`);
  return out;
}

export function permissionsWidenings(prev: ActionPermissions, next: ActionPermissions): string[] {
  return ACTION_CATEGORIES.flatMap((c) => permissionWidenings(c, prev[c], next[c]));
}

/** One-line description of what changed between two policies (for the version's change summary). */
export function describePolicyChange(
  prev: { preferences: SearchPreferences; permissions: ActionPermissions },
  next: { preferences: SearchPreferences; permissions: ActionPermissions },
): string {
  const parts: string[] = [];
  for (const k of Object.keys(next.preferences) as (keyof SearchPreferences)[])
    if (JSON.stringify(prev.preferences[k]) !== JSON.stringify(next.preferences[k]))
      parts.push(`preferences.${k}`);
  for (const c of ACTION_CATEGORIES)
    if (JSON.stringify(prev.permissions[c]) !== JSON.stringify(next.permissions[c]))
      parts.push(`permissions.${c}`);
  return parts.length ? `Changed ${parts.join(', ')}` : 'No change';
}
