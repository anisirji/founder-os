import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobPolicyVersions } from '../../db/tables/jobsearch';
import { currentPolicy, normalizePermissions } from '../../jobsearch/policy';
import {
  searchPreferencesSchema,
  type ActionPermissions,
  type SearchPreferences,
} from '../../jobsearch/types';
import { JOBS_MCP_GROUP } from './schemas';

const command = defineCommand({
  name: 'get_job_policy',
  description:
    'Read the saved job-search policy: search preferences (roles, seniority, locations, remote, compensation, employment types, hour overlap, excluded employers, limits, follow-up timing) and action permissions per category. Current version or an older one.',
  input: z.object({ version: z.number().int().min(0).optional() }),
  output: z.object({
    version: z.number().int(),
    preferences: z.custom<SearchPreferences>(),
    permissions: z.custom<ActionPermissions>(),
    changeSummary: z.string(),
    actor: z.string(),
    createdAt: z.string().nullable(),
  }),
  mutates: false,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const cur = currentPolicy(ctx.db);
    if (input.version === undefined || input.version === cur.version) return cur;
    const row = ctx.db
      .select()
      .from(jobPolicyVersions)
      .where(and(isNull(jobPolicyVersions.deletedAt), eq(jobPolicyVersions.version, input.version)))
      .get();
    if (!row) throw new CommandError('not_found', `Policy version ${input.version} not found`, 'version');
    return {
      version: row.version,
      preferences: searchPreferencesSchema.parse(row.preferences),
      permissions: normalizePermissions(row.permissions),
      changeSummary: row.changeSummary,
      actor: row.actor,
      createdAt: row.createdAt,
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    get_job_policy: typeof command;
  }
}
