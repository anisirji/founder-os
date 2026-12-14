import { z } from 'zod';
import { newId } from '../../db/ids';
import { bytes } from '../../bus/zod';
import { CommandError, defineCommand } from '../../bus/types';
import { getChatRuntime } from '../../chat/bus';

/**
 * Composer 📎 (DECISIONS §24): store the file in the Inbox (capture_image / capture_audio / capture_file as the
 * user), make sure it is processed now (a manual request, so it bypasses the daily auto cap), and post an
 * inbox card that shows the extraction cards inline.
 */
const command = defineCommand({
  name: 'chat_attach',
  description: 'Attach a file in the chat: capture it to the Inbox and process it.',
  input: z.object({
    threadId: z.string().nullable().optional(),
    data: bytes(),
    originalName: z.string().max(300),
    mime: z.string().max(100).optional(),
  }),
  output: z.object({ threadId: z.string(), inboxItemId: z.string(), assistantMessageId: z.string() }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  async run(_ctx, input) {
    const { bus } = getChatRuntime();
    const write = async (op: Record<string, unknown>) => {
      const r = await bus.runRaw('chat_write', op, { actor: 'system' });
      if (!r.ok) throw new CommandError(r.error.code, r.error.message);
      return (r.data as { id: string }).id;
    };
    const mime = input.mime ?? '';
    const cmd = mime.startsWith('image/')
      ? 'capture_image'
      : mime.startsWith('audio/')
        ? 'capture_audio'
        : 'capture_file';
    const cap = await bus.runRaw(
      cmd,
      { data: input.data, originalName: input.originalName, ...(mime ? { mime } : {}), source: 'ui' },
      { actor: 'user' },
    );
    if (!cap.ok) throw new CommandError(cap.error.code, cap.error.message, cap.error.field);
    const item = cap.data as { id: string; autoQueued: boolean };
    if (!item.autoQueued) await bus.runRaw('process_inbox_item', { id: item.id }, { actor: 'user' });

    const threadId =
      input.threadId ??
      (await write({ op: 'create_thread', title: `📎 ${input.originalName}`.slice(0, 60) }));
    await write({
      op: 'append',
      threadId,
      role: 'user',
      text: `📎 ${input.originalName}`,
      route: null,
      cards: [],
    });
    const assistantMessageId = await write({
      op: 'append',
      threadId,
      role: 'assistant',
      text: 'Saved to the Inbox. Review what I found below.',
      route: 'app',
      cards: [{ kind: 'inbox', id: newId(), inboxItemId: item.id, name: input.originalName }],
      undoToken: null,
    });
    return { threadId, inboxItemId: item.id, assistantMessageId };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    chat_attach: typeof command;
  }
}
