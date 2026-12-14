import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { stableStringify } from '../../bus/stable';
import { mcpApprovals } from '../../db/tables/mcp';
import { changePolicy } from '../../jobsearch/policyChange';
import { ACTION_CATEGORIES } from '../../jobsearch/types';
import { policyChangeResult } from './schemas';

/**
 * Applies an approved widening policy change (internal; DECISIONS §29). `confirm: 'always'`: the AI and MCP can
 * only reach it through the owner's approval (decide_mcp_approval runs it confirmed) — never directly.
 */
const command = defineCommand({
  name: 'apply_job_policy_change',
  description: 'Apply an owner-approved job-search policy change (internal).',
  input: z.object({
    change: z.union([
      z.object({ kind: z.literal('preferences'), patch: z.record(z.string(), z.unknown()) }),
      z.object({
        kind: z.literal('permission'),
        category: z.enum(ACTION_CATEGORIES),
        patch: z.record(z.string(), z.unknown()),
      }),
    ]),
    note: z.string().max(300).nullish(),
  }),
  output: policyChangeResult,
  mutates: true,
  exposeToAi: false,
  confirm: 'always',
  run(ctx, input) {
    // the approval being decided (still pending while it runs), for the version's audit trail
    const want = stableStringify({ change: input.change, note: input.note ?? null });
    const approval = ctx.db
      .select()
      .from(mcpApprovals)
      .where(
        and(
          isNull(mcpApprovals.deletedAt),
          eq(mcpApprovals.status, 'pending'),
          eq(mcpApprovals.command, 'apply_job_policy_change'),
        ),
      )
      .all()
      .find((a) => stableStringify(a.input) === want);
    return changePolicy(ctx, input.change, {
      approved: true,
      approvalId: approval?.id ?? null,
      note: input.note,
    });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    apply_job_policy_change: typeof command;
  }
}
