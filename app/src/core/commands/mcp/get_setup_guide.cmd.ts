import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { SETUP_GUIDE_VERSION } from '../../mcp/setup/setupGuide';
import { currentSetupGuide } from './_guide';

/**
 * The saved setup steps for connecting Codex, ChatGPT and Claude (DECISIONS §32), with live URLs and paths filled
 * in. No secrets. Also an MCP tool (jobs group), so an agent can read its own setup instructions.
 */
const command = defineCommand({
  name: 'get_setup_guide',
  description:
    'Setup steps for connecting Codex, ChatGPT and Claude to Founder OS: AGENTS.md snippet, Codex skill and config, ChatGPT connector steps, Claude config.',
  input: z.object({ category: z.enum(['general', 'codex', 'chatgpt', 'claude']).optional() }),
  output: z.object({
    version: z.number(),
    steps: z.array(
      z.object({
        key: z.string(),
        title: z.string(),
        category: z.string(),
        sortOrder: z.number(),
        body: z.string(),
        copy: z.boolean(),
        lang: z.string(),
      }),
    ),
  }),
  mutates: false,
  exposeToAi: true,
  run(ctx, input) {
    const steps = currentSetupGuide(ctx.db).filter((s) => !input.category || s.category === input.category);
    return { version: SETUP_GUIDE_VERSION, steps };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_setup_guide: typeof command;
  }
}
