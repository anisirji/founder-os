import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { newId } from '../../db/ids';
import { appendProfileVersion } from '../../jobsearch/records';
import { profileFactsSchema, profileSections } from '../../jobsearch/types';
import { JOBS_MCP_GROUP, text } from './schemas';

const command = defineCommand({
  name: 'replace_job_profile',
  description:
    'Save the whole verified profile at once (e.g. the first import from a résumé the owner confirmed). Creates a new profile version; items without an id get one.',
  input: z.object({
    facts: z.object({
      contact: z.record(z.string(), z.unknown()).optional(),
      employment: z.array(z.record(z.string(), z.unknown())).max(100).optional(),
      education: z.array(z.record(z.string(), z.unknown())).max(50).optional(),
      skills: z.array(z.record(z.string(), z.unknown())).max(300).optional(),
      projects: z.array(z.record(z.string(), z.unknown())).max(100).optional(),
      achievements: z.array(z.record(z.string(), z.unknown())).max(300).optional(),
      links: z.array(z.record(z.string(), z.unknown())).max(50).optional(),
    }),
    note: text(300).nullish(),
  }),
  output: z.object({ version: z.number().int() }),
  mutates: true,
  exposeToAi: false,
  confirm: 'ai_only',
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const raw: Record<string, unknown> = { contact: input.facts.contact ?? {} };
    for (const s of profileSections)
      raw[s] = (input.facts[s] ?? []).map((x) => ({
        ...x,
        id: typeof x.id === 'string' && x.id ? x.id : newId(),
      }));
    const parsed = profileFactsSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      const field = ['facts', ...issue.path].join('.');
      throw new CommandError('validation_error', `${field}: ${issue.message}`, field);
    }
    const v = appendProfileVersion(ctx, parsed.data, input.note || 'Profile replaced');
    return { version: v.version };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    replace_job_profile: typeof command;
  }
}
