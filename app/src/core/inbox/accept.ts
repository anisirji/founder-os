/**
 * Accepting an extraction card dispatches the domain command BY NAME through `ctx.run` (same transaction and
 * undo batch): task → create_task (with sourceInboxId), goal → create_goal, event → create_block,
 * update → log_goal_progress / complete_task / set_goal_status. Inputs are camelCase (INTEGRATION.md).
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, type Ctx } from '../bus/types';
import { extractions, goals, inboxItems, tasks, type Extraction } from '../db/schema';
import { localDateOf } from '../logic/time';
import { getPreference } from '../preferences/read';

export const extractionEdits = z
  .object({
    title: z.string().min(1).max(300).optional(),
    projectId: z.string().nullable().optional(),
    estimateMin: z.number().int().min(1).max(1440).nullable().optional(),
    dueAt: z.string().nullable().optional(),
    startAt: z.string().optional(),
    endAt: z.string().nullable().optional(),
    targetId: z.string().optional(),
    valueDelta: z.number().optional(),
  })
  .strict();
export type ExtractionEdits = z.infer<typeof extractionEdits>;

type UntypedRun = (name: string, input: unknown) => unknown;
const runByName = (ctx: Ctx, name: string, input: Record<string, unknown>): unknown => {
  const clean = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined && v !== null));
  return (ctx.run as unknown as UntypedRun)(name, clean);
};
const idOf = (out: unknown): string | null =>
  out && typeof out === 'object' && typeof (out as { id?: unknown }).id === 'string'
    ? (out as { id: string }).id
    : null;

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

/** Find a live goal / open task by exact (case-insensitive) title when the AI gave no id. */
function findTarget(ctx: Ctx, type: 'goal' | 'task', title: string | undefined): string | undefined {
  if (!title) return undefined;
  const t = type === 'goal' ? goals : tasks;
  const row = ctx.db
    .select({ id: t.id })
    .from(t)
    .where(and(isNull(t.deletedAt), sql`lower(${t.title}) = lower(${title})`))
    .get();
  return row?.id;
}

export interface AcceptResult {
  command: string;
  createdEntityId: string | null;
}

/** What accepting this card would do, or why it cannot be accepted as is (used by Accept all). */
export function planAccept(
  ctx: Ctx,
  x: Extraction,
  p: Record<string, unknown>,
): { command: string; input: Record<string, unknown> } {
  switch (x.type) {
    case 'task':
      return {
        command: 'create_task',
        input: {
          title: str(p.title),
          nextAction: str(p.nextAction),
          doneWhen: str(p.doneWhen),
          projectId: str(p.projectId),
          goalId:
            str(p.goalId) &&
            ctx.db
              .select({ id: goals.id })
              .from(goals)
              .where(eq(goals.id, str(p.goalId)!))
              .get()
              ? str(p.goalId)
              : undefined,
          estimateMin: num(p.estimateMin),
          priority: num(p.priority),
          dueAt: str(p.dueAt),
          sourceInboxId: x.inboxItemId,
        },
      };
    case 'goal':
      return {
        command: 'create_goal',
        input: {
          title: str(p.title),
          projectId: str(p.projectId),
          kind: p.kind === 'numeric' ? 'numeric' : 'binary',
          targetValue: num(p.targetValue),
          unit: str(p.unit),
          deadline: str(p.deadline),
          weeklyCommitMinutes: num(p.weeklyCommitMinutes),
        },
      };
    case 'event': {
      const startAt = str(p.startAt);
      if (!startAt || Number.isNaN(Date.parse(startAt)))
        throw new CommandError(
          'validation_error',
          'This event has no valid start time; edit it first',
          'startAt',
        );
      const start = new Date(Date.parse(startAt));
      const endRaw = str(p.endAt);
      const end =
        endRaw && !Number.isNaN(Date.parse(endRaw))
          ? new Date(Date.parse(endRaw))
          : new Date(start.getTime() + 30 * 60_000);
      return {
        command: 'create_block',
        input: {
          title: str(p.title),
          projectId: str(p.projectId),
          startAt: start.toISOString(),
          endAt: end.toISOString(),
          kind: p.kind === 'meeting' ? 'meeting' : p.kind === 'fixed' ? 'fixed' : 'flexible',
          protected: false,
        },
      };
    }
    case 'update': {
      const targetType = p.targetType === 'task' ? 'task' : 'goal';
      const targetId = str(p.targetId) ?? findTarget(ctx, targetType, str(p.title));
      if (!targetId)
        throw new CommandError(
          'validation_error',
          `Pick the ${targetType} this update belongs to (no ${targetType} called "${str(p.title) ?? ''}")`,
          'targetId',
        );
      const kind = p.kind;
      if (targetType === 'task') {
        if (kind !== 'done')
          throw new CommandError('validation_error', 'Only "done" updates can be applied to a task', 'kind');
        return { command: 'complete_task', input: { id: targetId } };
      }
      const goal = ctx.db.select().from(goals).where(eq(goals.id, targetId)).get();
      if (!goal || goal.deletedAt)
        throw new CommandError('invalid_reference', 'That goal no longer exists', 'targetId');
      if (kind === 'done' && goal.kind === 'numeric')
        return { command: 'set_goal_status', input: { id: targetId, status: 'done' } };
      const date = localDateOf(ctx.nowIso, getPreference(ctx.db, 'work.timezone'));
      return {
        command: 'log_goal_progress',
        input: {
          goalId: targetId,
          date,
          valueDelta: kind === 'note' ? 0 : (num(p.valueDelta) ?? 1),
          note: str(p.note) ?? str(p.evidence),
          evidenceRef: x.inboxItemId,
        },
      };
    }
  }
}

export function mergeEdits(
  payload: Record<string, unknown>,
  edits: ExtractionEdits | undefined,
): Record<string, unknown> {
  if (!edits) return payload;
  const out = { ...payload };
  for (const [k, v] of Object.entries(edits)) {
    if (v === undefined) continue;
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out;
}

/** Accept one proposed card (inside a mutating command). */
export function acceptExtraction(ctx: Ctx, id: string, edits?: ExtractionEdits): AcceptResult {
  const x = ctx.getOrThrow(extractions, id);
  if (x.status !== 'proposed') throw new CommandError('conflict', `This card is already ${x.status}`);
  const payload = mergeEdits(x.payload, edits);
  const { command, input } = planAccept(ctx, x, payload);
  const out = runByName(ctx, command, input);
  const createdEntityId =
    idOf(out) ?? (command === 'complete_task' || command === 'set_goal_status' ? String(input.id) : null);
  ctx.update(extractions, x.id, { status: 'accepted', payload, createdEntityId });
  closeItemIfSettled(ctx, x.inboxItemId);
  return { command, createdEntityId };
}

/** When an item has cards and none is still proposed, the item is done. */
export function closeItemIfSettled(ctx: Ctx, inboxItemId: string): void {
  const rows = ctx.db
    .select({ status: extractions.status })
    .from(extractions)
    .where(eq(extractions.inboxItemId, inboxItemId))
    .all();
  if (rows.length === 0 || rows.some((r) => r.status === 'proposed')) return;
  const item = ctx.db.select().from(inboxItems).where(eq(inboxItems.id, inboxItemId)).get();
  if (item && !item.deletedAt && item.status === 'ready') ctx.update(inboxItems, item.id, { status: 'done' });
}
