import { z } from 'zod';
import type { ChatStreamPayload } from '@shared/chat';
import { defineCommand } from '../../bus/types';
import { getChatRuntime } from '../../chat/bus';
import { sendChat } from '../../chat/send';
import { uiActionSchema } from './schemas';

declare module '@shared/events' {
  interface AniEvents {
    /** Live progress of an AI reply while chat_send runs (tagged with the sender's streamId). */
    'chat:stream': ChatStreamPayload;
  }
}

/**
 * Home / ⌘J composer send (DECISIONS §24): local parser first, AI otherwise; both messages are persisted.
 * Chat is a manual request, so the daily auto-request cap does not apply. With `streamId`, the AI reply also
 * streams as `chat:stream` events while this runs; the result is the same.
 */
const command = defineCommand({
  name: 'chat_send',
  description: 'Send a message from the Home chat or the AI panel.',
  input: z.object({
    threadId: z.string().nullable().optional(),
    text: z.string().trim().min(1).max(20_000),
    streamId: z.string().min(1).max(64).optional(),
  }),
  output: z.object({
    threadId: z.string(),
    userMessageId: z.string(),
    assistantMessageId: z.string(),
    route: z.enum(['local', 'ai', 'app']),
    uiActions: z.array(uiActionSchema),
  }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  run(_ctx, input) {
    return sendChat(getChatRuntime(), {
      threadId: input.threadId ?? null,
      text: input.text,
      streamId: input.streamId ?? null,
    });
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    chat_send: typeof command;
  }
}
