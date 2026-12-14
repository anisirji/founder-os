import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobSetupSteps } from '../../db/tables/jobsearch';
import { getConnectPorts } from '../../importexport/runtimePort';
import { fillPlaceholders } from '../../mcp/setup/setupGuide';
import { currentSetupGuide, setupGuideValues } from './_guide';

/** Copy one setup step's text (config, snippet, skill) to the clipboard (Settings → MCP and Jobs → Setup "Copy"). */
const command = defineCommand({
  name: 'copy_setup_guide_item',
  description: 'Copy a setup guide snippet to the clipboard.',
  input: z.object({ key: z.string().min(1) }),
  output: z.object({ copied: z.literal(true), key: z.string() }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run(ctx, input) {
    const copy = getConnectPorts().copyText;
    if (!copy) throw new CommandError('unavailable', 'Clipboard is not available');
    // a step the owner (or an agent) edited in the Jobs setup checklist is copied as saved
    const saved = ctx.db
      .select()
      .from(jobSetupSteps)
      .where(and(isNull(jobSetupSteps.deletedAt), eq(jobSetupSteps.key, input.key)))
      .get();
    if (saved && saved.source === 'user') {
      copy(fillPlaceholders(saved.body, setupGuideValues(ctx.db)));
      return { copied: true as const, key: saved.key };
    }
    const step = currentSetupGuide(ctx.db).find((s) => s.key === input.key);
    if (!step) throw new CommandError('not_found', `Unknown setup step ${input.key}`);
    copy(step.body);
    return { copied: true as const, key: step.key };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    copy_setup_guide_item: typeof command;
  }
}
