import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { listNeedsYou, type NeedsYouItem } from '../../jobsearch/needsYou';
import { JOBS_MCP_GROUP } from './schemas';

const command = defineCommand({
  name: 'list_job_needs_you',
  description:
    'The Needs You queue: things only the owner can do — verification/login steps, missing answers or facts, unmatched emails, unknown submission outcomes, policy approvals, and items agents added. Each item says which command resolves it.',
  input: z.object({}),
  output: z.array(z.custom<NeedsYouItem>()),
  mutates: false,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx) {
    return listNeedsYou(ctx.db);
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_job_needs_you: typeof command;
  }
}
