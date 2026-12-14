import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { ChatCard } from '@shared/chat';

/**
 * DECISIONS §24: the Home chat (and the ⌘J panel, which shares the active thread) is persisted locally.
 * Rows are written only by the chat commands as actor `system`, so ⌘Z never undoes a chat message; the
 * changes a turn makes to the user's data stay in their own batch (`undo_token`).
 */
export const aiThreads = sqliteTable(
  'ai_threads',
  {
    id: text('id').primaryKey(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    deletedAt: text('deleted_at'),
    title: text('title').notNull(),
    lastMessageAt: text('last_message_at').notNull(),
    messageCount: integer('message_count').notNull().default(0),
  },
  (t) => [index('ai_threads_last_idx').on(t.lastMessageAt)],
);

export const AI_MESSAGE_ROLES = ['user', 'assistant'] as const;
/** how an assistant message was produced: local parser (no AI), the AI provider, or the app itself */
export const AI_MESSAGE_ROUTES = ['local', 'ai', 'app'] as const;

export const aiMessages = sqliteTable(
  'ai_messages',
  {
    id: text('id').primaryKey(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    deletedAt: text('deleted_at'),
    threadId: text('thread_id')
      .notNull()
      .references(() => aiThreads.id),
    role: text('role', { enum: AI_MESSAGE_ROLES }).notNull(),
    text: text('text').notNull(),
    route: text('route', { enum: AI_MESSAGE_ROUTES }),
    /** rich result cards rendered under the text */
    cards: text('cards', { mode: 'json' }).$type<ChatCard[]>().notNull().default([]),
    /** undo batch of everything this turn changed (null when nothing changed) */
    undoToken: text('undo_token'),
    undone: integer('undone', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [index('ai_messages_thread_idx').on(t.threadId, t.createdAt)],
);

export type AiThread = typeof aiThreads.$inferSelect;
export type AiMessage = typeof aiMessages.$inferSelect;
