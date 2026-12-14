import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { jobConnections } from '../../db/tables/jobsearch';
import { looksLikeOtp, scrubOtp } from '../../jobsearch/scrub';
import { connectionRow, JOBS_MCP_GROUP, text } from './schemas';

/** A reference NAME of a protected credential (e.g. "jobs.linkedin.password"), never the secret itself. */
const secretRef = z
  .string()
  .trim()
  .max(120)
  .regex(
    /^[a-z0-9][a-z0-9._:-]*$/,
    'Use the NAME of the stored credential (e.g. jobs.linkedin), not the secret',
  );

const command = defineCommand({
  name: 'upsert_job_connection',
  description:
    'Save which account and execution environment (authorised browser profile / machine) to use for a job platform, plus a REFERENCE to the protected credential and the next login step. Never pass passwords, tokens, cookies, recovery codes or one-time codes.',
  input: z.object({
    id: z.string().optional(),
    platform: text(100).min(1, 'Platform is required'),
    account: text(200).min(1, 'Account is required'),
    executionEnv: text(200).min(1, 'Execution environment is required'),
    secretRef: secretRef.nullish(),
    nextLoginStep: text(500).nullish(),
    notes: text(2000).nullish(),
  }),
  output: connectionRow,
  mutates: true,
  exposeToAi: false,
  mcpGroup: JOBS_MCP_GROUP,
  run(ctx, input) {
    if (input.secretRef && looksLikeOtp(input.secretRef))
      throw new CommandError(
        'validation_error',
        'secretRef: Looks like a code, not a reference',
        'secretRef',
      );
    const existing = input.id
      ? ctx.getOrThrow(jobConnections, input.id)
      : ctx.db
          .select()
          .from(jobConnections)
          .where(
            and(
              isNull(jobConnections.deletedAt),
              eq(jobConnections.platform, input.platform),
              eq(jobConnections.account, input.account),
              eq(jobConnections.executionEnv, input.executionEnv),
            ),
          )
          .get();
    const values = {
      platform: input.platform,
      account: input.account,
      executionEnv: input.executionEnv,
      ...(input.secretRef !== undefined ? { secretRef: input.secretRef } : {}),
      ...(input.nextLoginStep !== undefined ? { nextLoginStep: scrubOtp(input.nextLoginStep) } : {}),
      ...(input.notes !== undefined ? { notes: scrubOtp(input.notes) } : {}),
    };
    return existing ? ctx.update(jobConnections, existing.id, values) : ctx.insert(jobConnections, values);
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    upsert_job_connection: typeof command;
  }
}
