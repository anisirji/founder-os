import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { ChatCard } from '@shared/chat';
import { CommandError, defineCommand } from '../../bus/types';
import { getChatRuntime } from '../../chat/bus';
import { aiMessages } from '../../db/tables/chat';

/**
 * Buttons on chat cards: Apply / Discard a plan or confirm card, and the per-turn Undo chip.
 * - Apply of an AI-gated change resolves its confirmation (runs as actor `ai` in the turn's batch).
 * - Apply of a proposal (propose_schedule card) runs apply_schedule as the user (its own ⌘Z step).
 * - Undo runs `undo` for the turn's (or card's) batch.
 * The card state is then saved on the message (actor `system`).
 */
const command = defineCommand({
  name: 'chat_card_action',
  description: 'Apply, discard or undo a chat card.',
  input: z.object({
    messageId: z.string(),
    cardId: z.string().optional(),
    action: z.enum(['apply', 'discard', 'undo']),
  }),
  output: z.object({
    status: z.enum(['applied', 'discarded', 'undone']),
    undoToken: z.string().nullable(),
    data: z.unknown().optional(),
  }),
  mutates: false,
  exposeToAi: false,
  exposeToMcp: false,
  async run(_ctx, input) {
    const { bus, db } = getChatRuntime();
    const msg = db
      .select()
      .from(aiMessages)
      .where(and(eq(aiMessages.id, input.messageId), isNull(aiMessages.deletedAt)))
      .get();
    if (!msg) throw new CommandError('not_found', 'This message was deleted');
    const card = input.cardId ? msg.cards.find((c) => c.id === input.cardId) : undefined;
    if (input.cardId && !card) throw new CommandError('not_found', 'Card not found');

    const save = async (patch: { cards?: ChatCard[]; undone?: boolean }) => {
      const r = await bus.runRaw(
        'chat_write',
        { op: 'patch_message', id: msg.id, ...patch },
        { actor: 'system' },
      );
      if (!r.ok) throw new CommandError(r.error.code, r.error.message);
    };
    const patchCard = (next: Partial<ChatCard>) =>
      msg.cards.map((c) => (c.id === card?.id ? ({ ...c, ...next } as ChatCard) : c));

    if (input.action === 'undo') {
      const token =
        card && (card.kind === 'plan' || card.kind === 'confirm') ? card.undoToken : msg.undoToken;
      if (!token) throw new CommandError('nothing_to_undo', 'Nothing to undo for this message');
      const r = await bus.runRaw('undo', { batchId: token }, { actor: 'user' });
      if (!r.ok && r.error.code !== 'already_undone') throw new CommandError(r.error.code, r.error.message);
      if (!card) await save({ undone: true });
      return { status: 'undone' as const, undoToken: null };
    }

    if (!card || (card.kind !== 'plan' && card.kind !== 'confirm'))
      throw new CommandError('validation_error', 'Only plan and confirm cards can be applied or discarded');
    if (card.status !== 'pending')
      throw new CommandError('conflict', `This change was already ${card.status}`);

    if (input.action === 'discard') {
      if (card.confirmationId)
        await bus.runRaw('ai_resolve_confirmation', { confirmationId: card.confirmationId, approve: false });
      await save({ cards: patchCard({ status: 'discarded' }) });
      return { status: 'discarded' as const, undoToken: null };
    }

    let undoToken: string | null = null;
    let data: unknown;
    if (card.confirmationId) {
      const r = await bus.runRaw('ai_resolve_confirmation', {
        confirmationId: card.confirmationId,
        approve: true,
      });
      if (!r.ok) {
        // an expired preview (app restarted) can still be applied by the user directly
        if (r.error.code !== 'not_found' || card.kind !== 'plan' || !card.apply)
          throw new CommandError(r.error.code, r.error.message);
      } else {
        const d = r.data as { undoToken: string | null; data?: unknown };
        undoToken = d.undoToken;
        data = d.data;
      }
    }
    if (!undoToken && card.kind === 'plan') {
      if (!card.apply) throw new CommandError('validation_error', 'This proposal has nothing to apply');
      const r = await bus.runRaw('apply_schedule', card.apply, { actor: 'user' });
      if (!r.ok) throw new CommandError(r.error.code, r.error.message, r.error.field);
      undoToken = r.undoToken ?? null;
      data = r.data;
    }
    await save({ cards: patchCard({ status: 'applied', undoToken }) });
    return { status: 'applied' as const, undoToken, ...(data !== undefined ? { data } : {}) };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    chat_card_action: typeof command;
  }
}
