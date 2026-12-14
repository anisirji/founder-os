import { and, desc, eq, isNull, like, notInArray, or, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { LEAD_STATUSES, leads } from '../../db/schema';
import { leadKind, leadSchema } from './schemas';

const command = defineCommand({
  name: 'list_leads',
  description:
    'List leads: status "open" (default: not enrolled or lost), "all", or one status; optional type and text search.',
  input: z.object({
    status: z.enum([...LEAD_STATUSES, 'open', 'all']).default('open'),
    kind: leadKind.optional(),
    search: z.string().trim().max(200).optional(),
  }),
  output: z.array(leadSchema),
  mutates: false,
  exposeToAi: true,
  run(ctx, input) {
    const where: SQL[] = [isNull(leads.deletedAt)];
    if (input.status === 'open') where.push(notInArray(leads.status, ['enrolled', 'lost']));
    else if (input.status !== 'all') where.push(eq(leads.status, input.status));
    if (input.kind) where.push(eq(leads.kind, input.kind));
    if (input.search) {
      const q = `%${input.search.replace(/[%_]/g, '')}%`;
      where.push(or(like(leads.name, q), like(leads.contact, q), like(leads.need, q))!);
    }
    return ctx.db
      .select()
      .from(leads)
      .where(and(...where))
      .orderBy(desc(leads.createdAt))
      .all();
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_leads: typeof command;
  }
}
