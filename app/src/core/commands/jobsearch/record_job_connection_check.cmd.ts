import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { CONNECTION_STATUSES, jobConnections, jobNeedsYou } from '../../db/tables/jobsearch';
import { logActivity } from '../../jobsearch/records';
import { scrubOtp } from '../../jobsearch/scrub';
import { agentId, connectionRow, JOBS_MCP_GROUP, needsYouRow, text } from './schemas';

const command = defineCommand({
  name: 'record_job_connection_check',
  description:
    'Record a connection check for an account: ok, needs_refresh, needs_verification (puts "Complete verification" in Needs You with the step to resume at), failed. Never record one-time codes; they are scrubbed.',
  input: z.object({
    id: z.string().min(1),
    status: z.enum(CONNECTION_STATUSES),
    nextLoginStep: text(500).nullish(),
    resumePoint: text(500).nullish(),
    note: text(1000).nullish(),
    agentId: agentId.nullish(),
  }),
  output: z.object({ connection: connectionRow, needsYou: needsYouRow.nullable() }),
  mutates: true,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const c = ctx.getOrThrow(jobConnections, input.id);
    const ok = input.status === 'ok';
    const connection = ctx.update(jobConnections, c.id, {
      status: input.status,
      lastCheckAt: ctx.nowIso,
      ...(ok ? { lastOkAt: ctx.nowIso, nextLoginStep: null } : {}),
      needsRefresh: input.status === 'needs_refresh' || input.status === 'needs_verification',
      ...(input.nextLoginStep !== undefined && !ok ? { nextLoginStep: scrubOtp(input.nextLoginStep) } : {}),
      ...(input.note !== undefined ? { notes: scrubOtp(input.note) } : {}),
    });
    const open = ctx.db
      .select()
      .from(jobNeedsYou)
      .where(
        and(
          isNull(jobNeedsYou.deletedAt),
          eq(jobNeedsYou.connectionId, c.id),
          eq(jobNeedsYou.kind, 'verification'),
          eq(jobNeedsYou.status, 'open'),
        ),
      )
      .get();
    let needsYou = open ?? null;
    if (input.status === 'needs_verification' && !open) {
      needsYou = ctx.insert(jobNeedsYou, {
        kind: 'verification',
        title: `Complete verification for ${c.platform} (${c.account})`,
        detail: scrubOtp(input.note ?? connection.nextLoginStep ?? null),
        connectionId: c.id,
        resumePoint: scrubOtp(input.resumePoint ?? connection.nextLoginStep ?? 'Resume at the login step'),
        status: 'open',
        createdBy: input.agentId ?? ctx.actor,
      });
    } else if (ok && open) {
      needsYou = ctx.update(jobNeedsYou, open.id, {
        status: 'resolved',
        resolvedAt: ctx.nowIso,
        resolution: 'Connection check ok',
      });
    }
    logActivity(ctx, {
      action: 'connection_check',
      outcome: ok ? 'succeeded' : 'failed',
      summary: `${c.platform} (${c.account}) on ${c.executionEnv}: ${input.status}`,
      agentId: input.agentId,
      resumePoint: ok ? null : (input.resumePoint ?? connection.nextLoginStep),
    });
    return { connection, needsYou };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    record_job_connection_check: typeof command;
  }
}
