import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { webController } from './_web';

/** Recent web sign-ins, pairing attempts, denials and commands run from a browser. */
const command = defineCommand({
  name: 'list_web_audit',
  description: 'Recent web version sign-ins and commands (audit log).',
  input: z.object({ limit: z.number().int().min(1).max(500).default(50) }),
  output: z.array(
    z.object({
      id: z.string(),
      at: z.string(),
      event: z.string(),
      ok: z.boolean(),
      command: z.string().nullable(),
      detail: z.string().nullable(),
      batchId: z.string().nullable(),
      sessionId: z.string().nullable(),
      passkeyId: z.string().nullable(),
      ip: z.string().nullable(),
      email: z.string().nullable(),
    }),
  ),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run(_ctx, input) {
    return webController()
      .audit.list(input.limit)
      .map((r) => ({
        id: r.id,
        at: r.at,
        event: r.event,
        ok: r.ok,
        command: r.command,
        detail: r.detail,
        batchId: r.batchId,
        sessionId: r.sessionId,
        passkeyId: r.passkeyId,
        ip: r.ip,
        email: r.email,
      }));
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_web_audit: typeof command;
  }
}
