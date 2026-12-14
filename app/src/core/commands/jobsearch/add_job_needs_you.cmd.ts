import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { jobApplications } from '../../db/schema';
import { jobConnections, jobNeedsYou, NEEDS_YOU_KINDS } from '../../db/tables/jobsearch';
import { scrubOtp } from '../../jobsearch/scrub';
import { agentId, JOBS_MCP_GROUP, needsYouRow, text } from './schemas';

const command = defineCommand({
  name: 'add_job_needs_you',
  description:
    "Put an item in the owner's Needs You queue (verification, missing answer, decision, review…) with where to resume; work on other items meanwhile. An identical open item is reused.",
  input: z.object({
    kind: z.enum(NEEDS_YOU_KINDS),
    title: text(300).min(1),
    detail: text(2000).nullish(),
    applicationId: z.string().nullish(),
    connectionId: z.string().nullish(),
    resumePoint: text(1000).nullish(),
    agentId: agentId.nullish(),
  }),
  output: z.object({ item: needsYouRow, created: z.boolean() }),
  mutates: true,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    if (input.applicationId) ctx.getOrThrow(jobApplications, input.applicationId);
    if (input.connectionId) ctx.getOrThrow(jobConnections, input.connectionId);
    const title = scrubOtp(input.title);
    const same = ctx.db
      .select()
      .from(jobNeedsYou)
      .where(and(isNull(jobNeedsYou.deletedAt), eq(jobNeedsYou.status, 'open'), eq(jobNeedsYou.title, title)))
      .all()
      .find((n) => n.applicationId === (input.applicationId ?? null) && n.kind === input.kind);
    if (same) return { item: same, created: false };
    const item = ctx.insert(jobNeedsYou, {
      kind: input.kind,
      title,
      detail: scrubOtp(input.detail ?? null),
      applicationId: input.applicationId ?? null,
      connectionId: input.connectionId ?? null,
      resumePoint: scrubOtp(input.resumePoint ?? null),
      status: 'open',
      createdBy: input.agentId ?? ctx.actor,
    });
    return { item, created: true };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    add_job_needs_you: typeof command;
  }
}
