import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  like,
  lte,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { JOB_STAGES, jobApplications, SUBMISSION_STATES } from '../../db/schema';
import { applicationRow, isoDateTime, JOBS_MCP_GROUP } from './schemas';

const command = defineCommand({
  name: 'list_job_applications',
  description:
    'List applications: stage "open" (default: not rejected or withdrawn), "all", "pre_submit" (saved/preparing/ready), or one stage; filter by submission status, next action due before a time, or text search on company/role. Sorted by applied date (or next action due with sort=next_action).',
  input: z.object({
    stage: z.enum([...JOB_STAGES, 'open', 'all', 'pre_submit']).default('open'),
    submissionStatus: z.enum(SUBMISSION_STATES).optional(),
    dueBefore: isoDateTime.optional(),
    search: z.string().trim().max(200).optional(),
    sort: z.enum(['applied', 'next_action', 'last_event']).default('applied'),
    limit: z.number().int().min(1).max(1000).default(500),
  }),
  output: z.array(applicationRow),
  mutates: false,
  exposeToAi: true,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    const t = jobApplications;
    const where: SQL[] = [isNull(t.deletedAt)];
    if (input.stage === 'open') where.push(notInArray(t.stage, ['rejected', 'withdrawn']));
    else if (input.stage === 'pre_submit') where.push(inArray(t.stage, ['saved', 'preparing', 'ready']));
    else if (input.stage !== 'all') where.push(eq(t.stage, input.stage));
    if (input.submissionStatus) where.push(eq(t.submissionStatus, input.submissionStatus));
    if (input.dueBefore) where.push(isNotNull(t.nextActionDueAt), lte(t.nextActionDueAt, input.dueBefore));
    if (input.search) {
      const q = `%${input.search.replace(/[%_]/g, '')}%`;
      where.push(or(like(t.company, q), like(t.role, q))!);
    }
    const order =
      input.sort === 'next_action'
        ? [sql`${t.nextActionDueAt} IS NULL`, asc(t.nextActionDueAt)]
        : input.sort === 'last_event'
          ? [desc(sql`coalesce(${t.lastEventAt}, ${t.updatedAt})`)]
          : [desc(t.appliedAt), desc(t.createdAt)];
    return ctx.db
      .select()
      .from(t)
      .where(and(...where))
      .orderBy(...order)
      .limit(input.limit)
      .all();
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_job_applications: typeof command;
  }
}
