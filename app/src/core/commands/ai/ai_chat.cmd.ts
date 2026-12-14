import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { getAi, pruneExpired } from '../../ai/runtime';
import type { ChatMessage } from '../../ai/types';
import type { Db } from '../../db/client';
import { goals, inboxItems, planBlocks, tasks } from '../../db/schema';
import { aiCommandCall, toolLabel } from './shared';

const ULID_REF = /\[([0-9A-HJKMNP-TV-Z]{26})\]/g;

/**
 * One AI panel turn (⌘J). The model reads and writes only through registered commands (actor `ai`, one undo
 * batch per turn). Bulk / confirm-gated calls are NOT run: they come back in `pending` as preview cards and
 * run only through `ai_resolve_confirmation`.
 */
const command = defineCommand({
  name: 'ai_chat',
  description: 'Send one message to the AI assistant.',
  input: z.object({
    text: z.string().min(1).max(20_000),
    history: z
      .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(40_000) }))
      .max(40)
      .default([]),
    readOnly: z.boolean().default(false),
  }),
  output: z.object({
    text: z.string(),
    batchId: z.string(),
    /** undo token for everything this turn changed (null when nothing changed) */
    undoToken: z.string().nullable(),
    toolResults: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        label: z.string(),
        ok: z.boolean(),
        mutating: z.boolean(),
        error: z.string().nullable(),
      }),
    ),
    pending: z.array(
      z.object({
        confirmationId: z.string(),
        command: z.string(),
        input: z.unknown(),
        entityCount: z.number(),
        reason: z.string(),
        preview: z.unknown().optional(),
      }),
    ),
    refs: z.array(z.object({ id: z.string(), label: z.string(), type: z.string() })),
  }),
  mutates: false,
  exposeToAi: false,
  async run(ctx, input) {
    const ai = getAi();
    pruneExpired(ai);
    const turn = await aiCommandCall(() =>
      ai.service.chat(input.history as ChatMessage[], input.text, { readOnly: input.readOnly }),
    );
    const toolResults = turn.toolCalls
      .filter((t) => !t.outcome.needsConfirmation)
      .map((t) => {
        let error: string | null = null;
        if (t.outcome.isError) {
          try {
            const parsed = JSON.parse(t.outcome.content) as { error?: { message?: string } };
            error = parsed.error?.message ?? 'Failed';
          } catch {
            error = 'Failed';
          }
        }
        return {
          id: t.call.id,
          name: t.call.name,
          label: toolLabel(t.call.name, t.call.input),
          ok: !t.outcome.isError,
          mutating: ai.bus.get(t.call.name)?.mutates ?? false,
          error,
        };
      });
    for (const nc of turn.pendingConfirmations) {
      ai.confirmations.set(nc.confirmation_id, {
        nc,
        executor: turn.executor,
        batchId: turn.batchId,
        createdAt: Date.now(),
      });
    }
    const changed = toolResults.some((r) => r.ok && r.mutating);
    return {
      text: turn.text,
      batchId: turn.batchId,
      undoToken: changed ? turn.batchId : null,
      toolResults,
      pending: turn.pendingConfirmations.map((nc) => ({
        confirmationId: nc.confirmation_id,
        command: nc.command,
        input: nc.input,
        entityCount: nc.entity_count,
        reason: nc.reason,
        ...(nc.preview !== undefined ? { preview: nc.preview } : {}),
      })),
      refs: resolveRefs(ctx.db, turn.text),
    };
  },
});

/** Records the answer mentions as `[id]` → links (S3-18 "answer cites … with links to the records"). */
function resolveRefs(db: Db, text: string) {
  const ids = [...new Set([...text.matchAll(ULID_REF)].map((m) => m[1]!))].slice(0, 20);
  if (!ids.length) return [];
  const out: { id: string; label: string; type: string }[] = [];
  const add = (type: string, rows: { id: string; title: string | null }[]) =>
    rows.forEach((r) => out.push({ id: r.id, label: r.title ?? r.id.slice(-6), type }));
  add(
    'task',
    db.select({ id: tasks.id, title: tasks.title }).from(tasks).where(inArray(tasks.id, ids)).all(),
  );
  add(
    'goal',
    db.select({ id: goals.id, title: goals.title }).from(goals).where(inArray(goals.id, ids)).all(),
  );
  add(
    'block',
    db
      .select({ id: planBlocks.id, title: planBlocks.title })
      .from(planBlocks)
      .where(inArray(planBlocks.id, ids))
      .all(),
  );
  add(
    'inbox_item',
    db
      .select({ id: inboxItems.id, title: inboxItems.rawText })
      .from(inboxItems)
      .where(inArray(inboxItems.id, ids))
      .all()
      .map((r) => ({ id: r.id, title: r.title ? r.title.slice(0, 40) : null })),
  );
  const known = new Set(out.map((r) => r.id));
  for (const id of ids) if (!known.has(id)) out.push({ id, label: id.slice(-6), type: 'record' });
  return out;
}

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    ai_chat: typeof command;
  }
}
