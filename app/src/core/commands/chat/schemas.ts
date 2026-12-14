import { z } from 'zod';
import type { ChatCard } from '@shared/chat';

/** Cards are produced by core (`src/core/chat/cards.ts`); their shape is typed in `@shared/chat`. */
export const cardSchema = z.custom<ChatCard>(
  (v) => !!v && typeof v === 'object' && typeof (v as { kind?: unknown }).kind === 'string',
);

export const messageSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  role: z.enum(['user', 'assistant']),
  text: z.string(),
  route: z.enum(['local', 'ai', 'app']).nullable(),
  cards: z.array(cardSchema),
  undoToken: z.string().nullable(),
  undone: z.boolean(),
  createdAt: z.string(),
});

export const threadSchema = z.object({
  id: z.string(),
  title: z.string(),
  lastMessageAt: z.string(),
  messageCount: z.number().int(),
  createdAt: z.string(),
});

export const uiActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('navigate'), path: z.string() }),
  z.object({ type: z.literal('voice') }),
  z.object({ type: z.literal('quick_checkin') }),
]);
