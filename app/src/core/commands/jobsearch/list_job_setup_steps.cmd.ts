import { asc, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobSetupSteps } from '../../db/tables/jobsearch';
import { fillPlaceholders } from '../../mcp/setup/setupGuide';
import { setupGuideValues } from '../mcp/_guide';
import { JOBS_MCP_GROUP, setupStepRow } from './schemas';

const command = defineCommand({
  name: 'list_job_setup_steps',
  description:
    'The saved job-search setup checklist (AGENTS.md snippet, Codex skill, ChatGPT connector, Claude config, accounts…) in order, with done state and Markdown instructions (live URLs and paths filled in; never secrets).',
  input: z.object({}),
  output: z.object({ steps: z.array(setupStepRow), done: z.number().int(), total: z.number().int() }),
  mutates: false,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx) {
    const steps = ctx.db
      .select()
      .from(jobSetupSteps)
      .where(isNull(jobSetupSteps.deletedAt))
      .orderBy(asc(jobSetupSteps.sortOrder), asc(jobSetupSteps.createdAt))
      .all();
    const values = setupGuideValues(ctx.db);
    for (const s of steps) s.body = fillPlaceholders(s.body, values);
    return { steps, done: steps.filter((s) => s.doneAt).length, total: steps.length };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_job_setup_steps: typeof command;
  }
}
