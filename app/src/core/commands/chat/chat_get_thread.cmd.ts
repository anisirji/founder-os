import { and, asc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { changeLog } from '../../db/schema';
import { aiMessages, aiThreads } from '../../db/tables/chat';
import { messageSchema, threadSchema } from './schemas';

/**
 * One chat thread with its messages. `undone` is live: a turn (or applied plan card) whose undo batch was
 * undone — by its chip or by ⌘Z — reads as undone.
 */
const command = defineCommand({
  name: 'chat_get_thread',
  description: 'Read one chat thread and its messages.',
  input: z.object({ id: z.string() }),
  output: z.object({ thread: threadSchema, messages: z.array(messageSchema) }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run(ctx, input) {
    const t = ctx.db
      .select()
      .from(aiThreads)
      .where(and(eq(aiThreads.id, input.id), isNull(aiThreads.deletedAt)))
      .get();
    if (!t) throw new CommandError('not_found', 'This chat was deleted');
    const rows = ctx.db
      .select()
      .from(aiMessages)
      .where(and(eq(aiMessages.threadId, t.id), isNull(aiMessages.deletedAt)))
      .orderBy(asc(aiMessages.createdAt), asc(aiMessages.id))
      .all();
    const tokens = new Set<string>();
    for (const r of rows) {
      if (r.undoToken) tokens.add(r.undoToken);
      for (const c of r.cards)
        if ((c.kind === 'plan' || c.kind === 'confirm') && c.undoToken) tokens.add(c.undoToken);
    }
    const undone = new Set(
      tokens.size
        ? ctx.db
            .selectDistinct({ b: changeLog.batchId })
            .from(changeLog)
            .where(and(inArray(changeLog.batchId, [...tokens]), isNotNull(changeLog.undoneBy)))
            .all()
            .map((x) => x.b)
        : [],
    );
    return {
      thread: {
        id: t.id,
        title: t.title,
        lastMessageAt: t.lastMessageAt,
        messageCount: t.messageCount,
        createdAt: t.createdAt,
      },
      messages: rows.map((r) => ({
        id: r.id,
        threadId: r.threadId,
        role: r.role,
        text: r.text,
        route: r.route,
        cards: r.cards.map((c) =>
          (c.kind === 'plan' || c.kind === 'confirm') &&
          c.status === 'applied' &&
          c.undoToken &&
          undone.has(c.undoToken)
            ? { ...c, undone: true }
            : c,
        ),
        undoToken: r.undoToken,
        undone: r.undone || (!!r.undoToken && undone.has(r.undoToken)),
        createdAt: r.createdAt,
      })),
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    chat_get_thread: typeof command;
  }
}
