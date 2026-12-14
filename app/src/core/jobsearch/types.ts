/**
 * Shapes of the job-search workspace's JSON documents (verified profile, search preferences, action permissions,
 * compensation, evidence) with their Zod schemas. Used by the tables (tables/jobsearch.ts) and the commands.
 */
import { z } from 'zod';

const str = (max = 300) => z.string().trim().max(max);
const id = z.string().trim().min(1).max(64);
/** YYYY or YYYY-MM or YYYY-MM-DD */
const partialDate = z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/, 'Use YYYY, YYYY-MM or YYYY-MM-DD');

// ---------------------------------------------------------------- evidence
export const evidenceRefSchema = z.object({
  /** confirmation, email, portal_state, user_instruction, screenshot, url, other */
  kind: str(40).min(1),
  /** message id, URL, file path, confirmation number… */
  ref: str(1000).min(1),
  note: str(1000).nullish(),
  at: z.string().nullish(),
});
export type EvidenceRef = z.infer<typeof evidenceRefSchema>;

// ---------------------------------------------------------------- verified profile
export const profileSections = [
  'employment',
  'education',
  'skills',
  'projects',
  'achievements',
  'links',
] as const;
export type ProfileListSection = (typeof profileSections)[number];

export const employmentFact = z.object({
  id,
  employer: str(200).min(1),
  title: str(200).min(1),
  startDate: partialDate,
  endDate: partialDate.nullish(),
  location: str(200).nullish(),
  summary: str(2000).nullish(),
  highlights: z.array(str(1000)).max(30).default([]),
});
export const educationFact = z.object({
  id,
  institution: str(200).min(1),
  degree: str(200).min(1),
  field: str(200).nullish(),
  startDate: partialDate.nullish(),
  endDate: partialDate.nullish(),
  grade: str(100).nullish(),
});
export const skillFact = z.object({
  id,
  name: str(100).min(1),
  category: str(100).nullish(),
  years: z.number().min(0).max(60).nullish(),
});
export const projectFact = z.object({
  id,
  name: str(200).min(1),
  role: str(200).nullish(),
  url: str(1000).nullish(),
  startDate: partialDate.nullish(),
  endDate: partialDate.nullish(),
  summary: str(2000).nullish(),
  tech: z.array(str(100)).max(40).default([]),
  highlights: z.array(str(1000)).max(30).default([]),
});
export const achievementFact = z.object({
  id,
  text: str(1000).min(1),
  /** the exact number(s), e.g. { value: 40, unit: '%' } */
  metric: z.object({ value: z.number(), unit: str(40) }).nullish(),
  /** employment / project id it belongs to */
  context: str(64).nullish(),
});
export const linkFact = z.object({ id, label: str(100).min(1), url: str(1000).min(1) });

export const profileContactSchema = z.object({
  name: str(200).nullish(),
  email: str(200).nullish(),
  phone: str(60).nullish(),
  location: str(200).nullish(),
  headline: str(300).nullish(),
});

export const SECTION_SCHEMAS = {
  employment: employmentFact,
  education: educationFact,
  skills: skillFact,
  projects: projectFact,
  achievements: achievementFact,
  links: linkFact,
} as const;

export const profileFactsSchema = z.object({
  contact: profileContactSchema.default({}),
  employment: z.array(employmentFact).max(100).default([]),
  education: z.array(educationFact).max(50).default([]),
  skills: z.array(skillFact).max(300).default([]),
  projects: z.array(projectFact).max(100).default([]),
  achievements: z.array(achievementFact).max(300).default([]),
  links: z.array(linkFact).max(50).default([]),
});
export type ProfileFacts = z.output<typeof profileFactsSchema>;
export const EMPTY_PROFILE: ProfileFacts = profileFactsSchema.parse({});

// ---------------------------------------------------------------- search preferences
export const UNKNOWN_HANDLING = ['skip', 'needs_you', 'allow'] as const;
export const COMP_BASIS = ['fixed', 'total'] as const;
export const COMP_PERIODS = ['year', 'month', 'hour'] as const;
export const WORK_MODES = ['remote', 'hybrid', 'onsite'] as const;
export const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'contract', 'internship', 'freelance'] as const;

const list = (max = 50) => z.array(str(200).min(1)).max(max);
const limit = z.number().int().min(0).max(1000).nullable();

export const searchPreferencesSchema = z.object({
  /** empty list = any */
  roleFamilies: list().default([]),
  seniority: list().default([]),
  /** countries / regions / cities you can work from or in; empty = any */
  locations: list().default([]),
  /** acceptable work modes; empty = any */
  workModes: z.array(z.enum(WORK_MODES)).max(3).default([]),
  compensation: z
    .object({
      minimum: z.number().min(0).nullable().default(null),
      currency: z.string().trim().toUpperCase().length(3).nullable().default(null),
      period: z.enum(COMP_PERIODS).default('year'),
      /** whether the minimum means fixed salary or total compensation */
      basis: z.enum(COMP_BASIS).default('fixed'),
      /** jobs whose compensation is undisclosed */
      undisclosed: z.enum(UNKNOWN_HANDLING).default('needs_you'),
    })
    .default({ minimum: null, currency: null, period: 'year', basis: 'fixed', undisclosed: 'needs_you' }),
  /** jobs whose location eligibility is still unknown */
  unknownLocation: z.enum(UNKNOWN_HANDLING).default('needs_you'),
  employmentTypes: z.array(z.enum(EMPLOYMENT_TYPES)).max(5).default([]),
  hourOverlap: z
    .object({ minHours: z.number().min(0).max(24).nullable().default(null), timezone: str(60).nullish() })
    .default({ minHours: null }),
  excludedEmployers: list(500).default([]),
  limits: z
    .object({
      applicationsPerDay: limit.default(null),
      followUpsPerDay: limit.default(null),
      outreachPerDay: limit.default(null),
    })
    .default({ applicationsPerDay: null, followUpsPerDay: null, outreachPerDay: null }),
  followUp: z
    .object({
      firstAfterDays: z.number().int().min(0).max(90).default(7),
      minDaysBetween: z.number().int().min(0).max(90).default(7),
      maxFollowUps: z.number().int().min(0).max(10).default(2),
    })
    .default({ firstAfterDays: 7, minDaysBetween: 7, maxFollowUps: 2 }),
  notes: str(2000).nullish(),
});
export type SearchPreferences = z.output<typeof searchPreferencesSchema>;

// ---------------------------------------------------------------- action permissions
export const ACTION_CATEGORIES = [
  'search_save',
  'tailor_draft',
  'submit',
  'reply',
  'follow_up',
  'outreach',
] as const;
export type ActionCategory = (typeof ACTION_CATEGORIES)[number];

export const permissionConditionsSchema = z.object({
  /** restrict to these role families (empty = any allowed by the search preferences) */
  roleFamilies: list().default([]),
  /** location eligibility must be confirmed `eligible` */
  requireLocationEligible: z.boolean().default(true),
  /** the posting must explicitly be remote */
  requireRemoteExplicit: z.boolean().default(false),
  /** compensation must be known and meet the saved minimum */
  requireCompensationMet: z.boolean().default(true),
  /** only verified profile facts may be used */
  requireVerifiedFacts: z.boolean().default(true),
  /** reply kinds the AI may send, e.g. scheduling, acknowledgement, documents (empty = any) */
  allowedReplyKinds: list().default([]),
  /** replies/messages that make a commitment (dates, salary, acceptance) need the owner */
  commitmentsNeedOwner: z.boolean().default(true),
  /** follow-ups stop once the other side replied */
  stopOnReply: z.boolean().default(true),
});

export const actionPermissionSchema = z.object({
  enabled: z.boolean().default(false),
  /** per local day; null = no extra limit */
  dailyLimit: limit.default(null),
  conditions: permissionConditionsSchema.default(permissionConditionsSchema.parse({})),
  notes: str(2000).nullish(),
});
export type ActionPermission = z.output<typeof actionPermissionSchema>;

export const actionPermissionsSchema = z.object({
  search_save: actionPermissionSchema,
  tailor_draft: actionPermissionSchema,
  submit: actionPermissionSchema,
  reply: actionPermissionSchema,
  follow_up: actionPermissionSchema,
  outreach: actionPermissionSchema,
});
export type ActionPermissions = z.output<typeof actionPermissionsSchema>;

const perm = (enabled: boolean): ActionPermission => actionPermissionSchema.parse({ enabled });

/** Version 0 (nothing saved yet): only internal work (search/save, tailoring) is allowed. */
export const DEFAULT_PERMISSIONS: ActionPermissions = {
  search_save: perm(true),
  tailor_draft: perm(true),
  submit: perm(false),
  reply: perm(false),
  follow_up: perm(false),
  outreach: perm(false),
};
export const DEFAULT_PREFERENCES: SearchPreferences = searchPreferencesSchema.parse({});

// ---------------------------------------------------------------- opportunities
export const opportunityLinkSchema = z.object({
  url: str(2000).min(1),
  /** linkedin, naukri, wellfound, company site, greenhouse… */
  board: str(100).nullish(),
  addedAt: z.string().nullish(),
});
export type OpportunityLink = z.infer<typeof opportunityLinkSchema>;

export const jobCompensationSchema = z.object({
  min: z.number().min(0).nullish(),
  max: z.number().min(0).nullish(),
  currency: z.string().trim().toUpperCase().length(3).nullish(),
  period: z.enum(COMP_PERIODS).default('year'),
  /** fixed salary or total compensation; unknown when the posting does not say */
  basis: z.enum([...COMP_BASIS, 'unknown']).default('unknown'),
  note: str(500).nullish(),
});
export type JobCompensation = z.output<typeof jobCompensationSchema>;

// ---------------------------------------------------------------- submissions
export const submissionAnswerSchema = z.object({
  question: str(2000).min(1),
  answer: str(10000),
  /** answer-bank row it came from */
  answerId: z.string().nullish(),
});
export type SubmissionAnswer = z.infer<typeof submissionAnswerSchema>;

// ---------------------------------------------------------------- patches (no defaults: omitted = unchanged)
const optList = (max = 50) => z.array(z.string().trim().min(1).max(200)).max(max).optional();
const optLimit = z.number().int().min(0).max(1000).nullable().optional();

export const preferencesPatchSchema = z.object({
  roleFamilies: optList(),
  seniority: optList(),
  locations: optList(),
  workModes: z.array(z.enum(WORK_MODES)).max(3).optional(),
  compensation: z
    .object({
      minimum: z.number().min(0).nullable().optional(),
      currency: z.string().trim().toUpperCase().length(3).nullable().optional(),
      period: z.enum(COMP_PERIODS).optional(),
      basis: z.enum(COMP_BASIS).optional(),
      undisclosed: z.enum(UNKNOWN_HANDLING).optional(),
    })
    .optional(),
  unknownLocation: z.enum(UNKNOWN_HANDLING).optional(),
  employmentTypes: z.array(z.enum(EMPLOYMENT_TYPES)).max(5).optional(),
  hourOverlap: z
    .object({
      minHours: z.number().min(0).max(24).nullable().optional(),
      timezone: z.string().trim().max(60).nullable().optional(),
    })
    .optional(),
  excludedEmployers: optList(500),
  limits: z
    .object({ applicationsPerDay: optLimit, followUpsPerDay: optLimit, outreachPerDay: optLimit })
    .optional(),
  followUp: z
    .object({
      firstAfterDays: z.number().int().min(0).max(90).optional(),
      minDaysBetween: z.number().int().min(0).max(90).optional(),
      maxFollowUps: z.number().int().min(0).max(10).optional(),
    })
    .optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});

export const permissionPatchSchema = z.object({
  enabled: z.boolean().optional(),
  dailyLimit: optLimit,
  conditions: z
    .object({
      roleFamilies: optList(),
      requireLocationEligible: z.boolean().optional(),
      requireRemoteExplicit: z.boolean().optional(),
      requireCompensationMet: z.boolean().optional(),
      requireVerifiedFacts: z.boolean().optional(),
      allowedReplyKinds: optList(),
      commitmentsNeedOwner: z.boolean().optional(),
      stopOnReply: z.boolean().optional(),
    })
    .optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});

/** Remove undefined keys (one level deep) so a patch only names what changes. */
export function compactPatch<T extends Record<string, unknown>>(patch: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const inner = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined));
      if (Object.keys(inner).length) out[k] = inner;
    } else out[k] = v;
  }
  return out;
}
