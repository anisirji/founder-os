import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { newId } from '../../db/ids';
import { appendProfileVersion, currentProfile } from '../../jobsearch/records';
import {
  achievementFact,
  educationFact,
  employmentFact,
  linkFact,
  profileContactSchema,
  projectFact,
  skillFact,
  type ProfileFacts,
  type ProfileListSection,
} from '../../jobsearch/types';
import { JOBS_MCP_GROUP } from './schemas';

const opt = <T extends z.ZodObject>(s: T) => s.extend({ id: z.string().trim().min(1).max(64).optional() });
const SECTIONS = {
  employment: opt(employmentFact),
  education: opt(educationFact),
  skills: opt(skillFact),
  projects: opt(projectFact),
  achievements: opt(achievementFact),
  links: opt(linkFact),
} as const;

const command = defineCommand({
  name: 'set_profile_fact',
  description:
    'Add or change ONE verified profile fact; pass exactly one of contact / employment / education / skills / projects / achievements / links (with id to replace an existing item). Creates a new profile version; only use facts the owner confirmed.',
  input: z.object({
    contact: profileContactSchema.optional(),
    employment: SECTIONS.employment.optional(),
    education: SECTIONS.education.optional(),
    skills: SECTIONS.skills.optional(),
    projects: SECTIONS.projects.optional(),
    achievements: SECTIONS.achievements.optional(),
    links: SECTIONS.links.optional(),
  }),
  output: z.object({
    version: z.number().int(),
    section: z.string(),
    id: z.string().nullable(),
    created: z.boolean(),
  }),
  mutates: true,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const given = Object.entries(input).filter(([, v]) => v !== undefined);
    if (given.length !== 1)
      throw new CommandError('validation_error', 'Pass exactly one section (contact, employment, …)');
    const [section, value] = given[0]!;
    const facts: ProfileFacts = structuredClone(currentProfile(ctx.db)!.facts);
    if (section === 'contact') {
      facts.contact = { ...facts.contact, ...(value as ProfileFacts['contact']) };
      const v = appendProfileVersion(ctx, facts, 'contact updated');
      return { version: v.version, section, id: null, created: false };
    }
    const key = section as ProfileListSection;
    const item = { ...(value as { id?: string }), id: (value as { id?: string }).id ?? newId() };
    const list = facts[key] as { id: string }[];
    const idx = list.findIndex((x) => x.id === item.id);
    if (idx >= 0) list[idx] = item as never;
    else list.push(item as never);
    const label =
      (item as { employer?: string; institution?: string; name?: string; label?: string; text?: string })
        .employer ??
      (item as { institution?: string }).institution ??
      (item as { name?: string }).name ??
      (item as { label?: string }).label ??
      (item as { text?: string }).text?.slice(0, 60) ??
      item.id;
    const v = appendProfileVersion(ctx, facts, `${key}: ${idx >= 0 ? 'changed' : 'added'} ${label}`);
    return { version: v.version, section: key, id: item.id, created: idx < 0 };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    set_profile_fact: typeof command;
  }
}
