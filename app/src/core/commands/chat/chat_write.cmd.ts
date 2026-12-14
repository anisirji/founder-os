import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { aiMessages, aiThreads } from '../../db/tables/chat';
import { cardSchema } from './schemas';

/**
 * Internal writer for chat threads and messages (actor `system` only, so ⌘Z never picks a chat write).
 * Called by the other chat commands; the renderer never calls it directly.
 */
const command = defineCommand({
  name: 'chat_write',
  description: 'Internal: write a chat thread or message.',
  input: z.discriminatedUnion('op', [
    z.object({ op: z.literal('create_thread'), title: z.string().min(1).max(200) }),
    z.object({ op: z.literal('rename_thread'), id: z.string(), title: z.string().trim().min(1).max(200) }),
    z.object({ op: z.literal('delete_thread'), id: z.string() }),
    z.object({
      op: z.literal('append'),
      threadId: z.string(),
      role: z.enum(['user', 'assistant']),
      text: z.string().max(40_000),
      route: z.enum(['local', 'ai', 'app']).nullable(),
      cards: z.array(cardSchema).max(20),
      undoToken: z.string().nullable().optional(),
    }),
    z.object({
      op: z.literal('patch_message'),
      id: z.string(),
      cards: z.array(cardSchema).max(20).optional(),
      undone: z.boolean().optional(),
    }),
  ]),
  output: z.object({ id: z.string() }),
  mutates: true,
  exposeToAi: false,
  exposeToMcp: false,
  run(ctx, input) {
    if (ctx.actor !== 'system') throw new CommandError('read_only', 'chat_write is internal');
    switch (input.op) {
      case 'create_thread':
        return {
          id: ctx.insert(aiThreads, { title: input.title, lastMessageAt: ctx.nowIso, messageCount: 0 }).id,
        };
      case 'rename_thread':
        ctx.getOrThrow(aiThreads, input.id);
        ctx.update(aiThreads, input.id, { title: input.title });
        return { id: input.id };
      case 'delete_thread':
        ctx.getOrThrow(aiThreads, input.id);
        ctx.softDelete(aiThreads, input.id);
        return { id: input.id };
      case 'append': {
        const t = ctx.getOrThrow(aiThreads, input.threadId);
        const row = ctx.insert(aiMessages, {
          threadId: t.id,
          role: input.role,
          text: input.text,
          route: input.route,
          cards: input.cards,
          undoToken: input.undoToken ?? null,
          undone: false,
        });
        ctx.update(aiThreads, t.id, { lastMessageAt: ctx.nowIso, messageCount: t.messageCount + 1 });
        return { id: row.id };
      }
      case 'patch_message': {
        ctx.getOrThrow(aiMessages, input.id);
        ctx.update(aiMessages, input.id, {
          ...(input.cards ? { cards: input.cards } : {}),
          ...(input.undone !== undefined ? { undone: input.undone } : {}),
        });
        return { id: input.id };
      }
    }
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    chat_write: typeof command;
  }
}
