import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { appendProfileVersion, currentProfile } from '../../jobsearch/records';
import { profileSections, type ProfileFacts } from '../../jobsearch/types';
import { JOBS_MCP_GROUP } from './schemas';

const command = defineCommand({
  name: 'remove_profile_fact',
  description: 'Remove one verified profile fact by section and id (creates a new profile version).',
  input: z.object({ section: z.enum(profileSections), id: z.string().min(1) }),
  output: z.object({ version: z.number().int() }),
  mutates: true,
  exposeToAi: true,
  confirm: 'ai_only',
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const facts: ProfileFacts = structuredClone(currentProfile(ctx.db)!.facts);
    const list = facts[input.section] as { id: string }[];
    const idx = list.findIndex((x) => x.id === input.id);
    if (idx < 0) throw new CommandError('not_found', `No ${input.section} fact ${input.id}`, 'id');
    list.splice(idx, 1);
    const v = appendProfileVersion(ctx, facts, `${input.section}: removed ${input.id}`);
    return { version: v.version };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    remove_profile_fact: typeof command;
  }
}
