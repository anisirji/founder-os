import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { getChatRuntime } from '../../chat/bus';

/** New chat / rename / delete from the history list. Written as actor `system` (never on the ⌘Z stack). */
const command = defineCommand({
  name: 'chat_thread_action',
  description: 'Create, rename or delete a chat thread.',
  input: z.discriminatedUnion('action', [
    z.object({ action: z.literal('create'), title: z.string().trim().max(200).optional() }),
    z.object({ action: z.literal('rename'), id: z.string(), title: z.string().trim().min(1).max(200) }),
    z.object({ action: z.literal('delete'), id: z.string() }),
  ]),
  output: z.object({ id: z.string() }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  async run(_ctx, input) {
    const { bus } = getChatRuntime();
    const op =
      input.action === 'create'
        ? { op: 'create_thread', title: input.title || 'New chat' }
        : input.action === 'rename'
          ? { op: 'rename_thread', id: input.id, title: input.title }
          : { op: 'delete_thread', id: input.id };
    const res = await bus.runRaw('chat_write', op, { actor: 'system' });
    if (!res.ok) throw new CommandError(res.error.code, res.error.message);
    return res.data as { id: string };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    chat_thread_action: typeof command;
  }
}
