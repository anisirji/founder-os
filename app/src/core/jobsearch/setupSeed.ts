/**
 * Bundled setup guide (DECISIONS §32): `src/core/mcp/setup/setup-steps.json` (owned by the MCP / remote-access
 * work) is seeded into `job_setup_steps` by key. Missing keys are added; rows still holding seeded content are
 * refreshed when the guide changes; rows the owner or an agent edited (source `user`) and done-ticks are kept.
 * If the JSON is not present on this branch the glob is empty and nothing is seeded.
 */
import { z } from 'zod';

export const seedStepSchema = z.object({
  key: z.string().min(1).max(80),
  title: z.string().min(1).max(200),
  category: z.string().max(60).nullish(),
  sortOrder: z.number().int().default(0),
  body: z.string().max(50_000).default(''),
  copy: z.boolean().default(false),
  lang: z.string().max(40).nullish(),
});
export type SeedStep = z.output<typeof seedStepSchema>;

const files = import.meta.glob<{ steps?: unknown[] }>('../mcp/setup/setup-steps.json', {
  eager: true,
  import: 'default',
});

export function bundledSetupSteps(): SeedStep[] {
  const file = Object.values(files)[0];
  if (!file?.steps) return [];
  return file.steps.flatMap((s) => {
    const r = seedStepSchema.safeParse(s);
    return r.success ? [r.data] : [];
  });
}
