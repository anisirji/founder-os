/**
 * Schedule changes for the plan domain: normalise a proposal (partial edits merged onto the stored rows),
 * validate it with `@core/logic` validateSchedule (locks, overlaps, ranges) and apply it atomically as
 * versioned rows. Originals are never overwritten: a move or edit inserts a new row in a plan revision and
 * sets `superseded_by` on the old one; a delete is a soft delete (SPEC §0 rule 2, §3 invariants).
 */
import { and, eq, isNull } from 'drizzle-orm';
import type { Actor } from '@shared/result';
import { CommandError, type Ctx } from '../bus/types';
import type { Db } from '../db/client';
import { planBlocks, planRevisions, tasks, type BLOCK_KINDS } from '../db/schema';
import {
  localDateOf,
  localTimeOf,
  normalizeIso,
  validateSchedule,
  type PlanBlock as LogicBlock,
  type ProposedBlock,
  type ScheduleDiff,
} from '../logic';
import {
  blocksByIds,
  currentBlocksIn,
  getBlockRow,
  lockPolicy,
  timezoneOf,
  toLogicBlock,
  type BlockRow,
  type LockPolicy,
} from './blocks';

export type BlockKind = (typeof BLOCK_KINDS)[number];

/** One entry of a proposal: with `id` → move/edit that block (omitted fields keep their value); without → create. */
export interface BlockChangeInput {
  id?: string;
  title?: string;
  projectId?: string | null;
  taskId?: string | null;
  startAt?: string;
  endAt?: string;
  kind?: BlockKind;
  protected?: boolean;
  /** create only */
  templateId?: string | null;
  publishToGoogle?: boolean;
  calendarSource?: 'local' | 'google';
  externalEventId?: string | null;
  externalCalendarId?: string | null;
}

export interface ScheduleInput {
  upserts: BlockChangeInput[];
  deletes: string[];
}

export type PlanErrorCode =
  'locked' | 'overlap' | 'invalid_range' | 'not_found' | 'not_current' | 'duplicate' | 'validation_error';

export interface PlanError {
  code: PlanErrorCode;
  message: string;
  /** existing block id, or `new:<index>` for a created block */
  ref: string;
  otherRef?: string;
  /** true when the user (not ai/mcp/import) may override this after confirming */
  confirmable?: boolean;
}

export interface PlanValidation {
  ok: boolean;
  errors: PlanError[];
  diff: ScheduleDiff;
  changeCount: number;
  needsPreview: boolean;
  policy: LockPolicy;
  /** upsert index → creation extras */
  extras: Map<number, BlockChangeInput>;
  rowsById: Map<string, BlockRow>;
}

const fmt = (iso: string, tz: string) => localTimeOf(iso, tz);

/**
 * Validate a proposal for an actor. Pre-checks (missing fields, unknown / superseded ids) and the logic
 * validation are merged into one error list.
 */
export function validateForActor(
  db: Db,
  input: ScheduleInput,
  actor: Actor,
  confirmLocked?: boolean,
): PlanValidation {
  const tz = timezoneOf(db);
  const errors: PlanError[] = [];
  const extras = new Map<number, BlockChangeInput>();
  const refIds = [...new Set([...input.deletes, ...input.upserts.flatMap((u) => (u.id ? [u.id] : []))])];
  const refRows = blocksByIds(db, refIds);
  const rowsById = new Map(refRows.map((r) => [r.id, r]));

  const usable = (id: string, ref: string): BlockRow | null => {
    const row = rowsById.get(id);
    if (!row || row.deletedAt) {
      errors.push({ code: 'not_found', message: `Block ${id} does not exist`, ref });
      return null;
    }
    if (row.supersededBy) {
      errors.push({
        code: 'not_current',
        message: `"${row.title}" was already changed; use the current version ${currentIdOf(db, id)}`,
        ref,
      });
      return null;
    }
    return row;
  };

  const proposal: { upserts: ProposedBlock[]; deletes: string[] } = { upserts: [], deletes: [] };
  // Keep upsert indices aligned with `new:<i>` refs from validateSchedule: map logic index → input index.
  const logicToInput: number[] = [];
  for (const id of input.deletes) if (usable(id, id)) proposal.deletes.push(id);

  input.upserts.forEach((u, i) => {
    const ref = u.id ?? `new:${i}`;
    let startAt: string | undefined;
    let endAt: string | undefined;
    try {
      startAt = u.startAt ? normalizeIso(u.startAt) : undefined;
      endAt = u.endAt ? normalizeIso(u.endAt) : undefined;
    } catch {
      errors.push({ code: 'invalid_range', message: `Invalid time for "${u.title ?? ref}"`, ref });
      return;
    }
    if (u.id) {
      const row = usable(u.id, ref);
      if (!row) return;
      const base = toLogicBlock(row);
      logicToInput.push(i);
      proposal.upserts.push({
        ...base,
        id: row.id,
        title: u.title ?? base.title,
        project_id: u.projectId !== undefined ? u.projectId : base.project_id,
        task_id: u.taskId !== undefined ? u.taskId : base.task_id,
        start_at: startAt ?? base.start_at,
        end_at: endAt ?? base.end_at,
        kind: u.kind ?? base.kind,
        protected: u.protected ?? base.protected,
      });
      return;
    }
    let title = u.title?.trim();
    let projectId = u.projectId ?? null;
    if (u.taskId) {
      const task = db
        .select({ title: tasks.title, projectId: tasks.projectId })
        .from(tasks)
        .where(and(eq(tasks.id, u.taskId), isNull(tasks.deletedAt)))
        .get();
      if (!task) {
        errors.push({ code: 'not_found', message: `Task ${u.taskId} does not exist`, ref });
        return;
      }
      title ||= task.title;
      if (u.projectId === undefined) projectId = task.projectId;
    }
    if (!title) {
      errors.push({ code: 'validation_error', message: 'A new block needs a title (or a task)', ref });
      return;
    }
    if (!startAt || !endAt) {
      errors.push({ code: 'validation_error', message: `"${title}" needs a start and an end`, ref });
      return;
    }
    if (u.calendarSource === 'google' && actor !== 'system' && actor !== 'import') {
      errors.push({
        code: 'validation_error',
        message: 'Only calendar sync can create Google blocks',
        ref,
      });
      return;
    }
    extras.set(i, u);
    logicToInput.push(i);
    proposal.upserts.push({
      title,
      project_id: projectId,
      task_id: u.taskId ?? null,
      start_at: startAt,
      end_at: endAt,
      kind: u.kind ?? 'flexible',
      protected: u.protected ?? false,
      calendar_source: u.calendarSource ?? 'local',
    });
  });

  // Existing current plan around every touched range.
  const ranges = [
    ...proposal.upserts.map((p) => [p.start_at, p.end_at] as const),
    ...[...rowsById.values()].map((r) => [r.startAt, r.endAt] as const),
  ];
  let existing: LogicBlock[] = [];
  if (ranges.length) {
    const from = ranges.reduce((m, r) => (r[0] < m ? r[0] : m), ranges[0]![0]);
    const to = ranges.reduce((m, r) => (r[1] > m ? r[1] : m), ranges[0]![1]);
    const around = currentBlocksIn(db, from, to);
    const byId = new Map(around.map((r) => [r.id, r]));
    for (const r of rowsById.values()) if (!r.deletedAt && !r.supersededBy) byId.set(r.id, r);
    existing = [...byId.values()].map(toLogicBlock);
  }

  const policy = lockPolicy(actor, confirmLocked);
  const v = validateSchedule(existing, proposal, { allowLockedChanges: policy === 'allow' });

  // Remap `new:<logicIndex>` refs to `new:<inputIndex>`.
  const remap = (ref: string) => {
    const m = /^new:(\d+)$/.exec(ref);
    return m ? `new:${logicToInput[Number(m[1])]}` : ref;
  };
  const existingById = new Map(existing.map((b) => [b.id, b]));
  const titleOf = (ref: string): string => {
    const m = /^new:(\d+)$/.exec(ref);
    if (m) return proposal.upserts[Number(m[1])]?.title ?? ref;
    return existingById.get(ref)?.title ?? ref;
  };
  const rangeOf = (ref: string): string => {
    const m = /^new:(\d+)$/.exec(ref);
    const b = m ? proposal.upserts[Number(m[1])] : existingById.get(ref);
    return b ? `${fmt(b.start_at, tz)}–${fmt(b.end_at, tz)}` : '';
  };
  const googleRefs = new Set(
    proposal.upserts
      .map((p, i) => ({ p, ref: p.id ?? `new:${i}` }))
      .filter(({ p }) => p.calendar_source === 'google')
      .map(({ ref }) => ref),
  );

  for (const e of v.errors) {
    if (e.code === 'OVERLAP' && googleRefs.has(e.ref)) continue; // synced meetings may overlap local blocks (A-19)
    switch (e.code) {
      case 'LOCKED_BLOCK':
        errors.push({ code: 'locked', message: e.message, ref: e.ref, confirmable: policy === 'confirm' });
        break;
      case 'OVERLAP':
        errors.push({
          code: 'overlap',
          message: `"${titleOf(e.ref)}" overlaps "${titleOf(e.other_ref!)}" ${rangeOf(e.other_ref!)}`,
          ref: remap(e.ref),
          otherRef: remap(e.other_ref!),
        });
        break;
      case 'INVALID_RANGE':
        errors.push({ code: 'invalid_range', message: e.message, ref: remap(e.ref) });
        break;
      case 'NOT_FOUND':
        errors.push({ code: 'not_found', message: e.message, ref: remap(e.ref) });
        break;
      case 'DUPLICATE':
        errors.push({ code: 'duplicate', message: e.message, ref: remap(e.ref) });
        break;
    }
  }

  // Re-key created refs to input indices so callers can match them.
  const diff: ScheduleDiff = { ...v.diff, created: v.diff.created.map((c) => ({ ...c, ref: remap(c.ref) })) };
  return {
    ok: errors.length === 0,
    errors,
    diff,
    changeCount: v.change_count,
    needsPreview: v.needs_preview,
    policy,
    extras,
    rowsById,
  };
}

/** Follow superseded_by to the current version of a block. */
export function currentIdOf(db: Db, id: string): string {
  let cur = id;
  for (let i = 0; i < 100; i++) {
    const row = getBlockRow(db, cur);
    if (!row?.supersededBy) return cur;
    cur = row.supersededBy;
  }
  return cur;
}

/** Turn validation errors into the CommandError a mutating command throws. */
export function throwIfInvalid(v: PlanValidation): void {
  if (v.ok) return;
  const locked = v.errors.filter((e) => e.code === 'locked');
  if (locked.length && v.policy === 'confirm' && locked.length === v.errors.length) {
    throw new CommandError(
      'confirmation_required',
      `${locked[0]!.message}. Confirm to change a locked block.`,
      'confirmLocked',
    );
  }
  const first = locked[0] ?? v.errors[0]!;
  const code =
    first.code === 'locked'
      ? 'locked'
      : first.code === 'overlap'
        ? 'overlap'
        : first.code === 'not_found'
          ? 'not_found'
          : first.code === 'not_current'
            ? 'conflict'
            : 'validation_error';
  const more = v.errors.length > 1 ? ` (+${v.errors.length - 1} more)` : '';
  throw new CommandError(code, `${first.message}${more}`);
}

/** Lazily creates one plan_revisions row per local date touched in this command. */
export class RevisionScope {
  private byDate = new Map<string, string>();
  constructor(
    private ctx: Ctx,
    private reason: string | null,
    private tz: string,
  ) {}
  idFor(startAt: string): string {
    const date = localDateOf(startAt, this.tz);
    let id = this.byDate.get(date);
    if (!id) {
      id = this.ctx.insert(planRevisions, { date, reason: this.reason, actor: this.ctx.actor }).id;
      this.byDate.set(date, id);
    }
    return id;
  }
  ids(): string[] {
    return [...this.byDate.values()];
  }
}

export interface ApplyResult {
  revisionIds: string[];
  created: string[];
  moved: { fromId: string; toId: string }[];
  deleted: string[];
  changeCount: number;
}

/** Insert a new version of `old` with `after` values; the old row gets superseded_by = new id. */
export function supersede(
  ctx: Ctx,
  old: BlockRow,
  after: Pick<LogicBlock, 'title' | 'project_id' | 'task_id' | 'start_at' | 'end_at' | 'kind' | 'protected'>,
  revisionId: string,
): BlockRow {
  const timeChanged = old.startAt !== after.start_at || old.endAt !== after.end_at;
  const row = ctx.insert(planBlocks, {
    taskId: after.task_id ?? null,
    title: after.title,
    projectId: after.project_id ?? null,
    startAt: after.start_at,
    endAt: after.end_at,
    kind: after.kind,
    protected: after.protected,
    externalEventId: old.externalEventId,
    externalCalendarId: old.externalCalendarId,
    publishToGoogle: old.publishToGoogle,
    calendarSource: old.calendarSource,
    revisionId,
    supersededBy: null,
    snoozedUntil: timeChanged ? null : old.snoozedUntil,
    templateId: old.templateId,
  });
  ctx.update(planBlocks, old.id, { supersededBy: row.id });
  return row;
}

/** Validate and apply a schedule change atomically (call from a mutating command). */
export function applySchedule(
  ctx: Ctx,
  input: ScheduleInput,
  opts: { reason?: string | null; confirmLocked?: boolean },
): ApplyResult {
  const v = validateForActor(ctx.db, input, ctx.actor, opts.confirmLocked);
  throwIfInvalid(v);
  if (v.changeCount === 0) {
    return { revisionIds: [], created: [], moved: [], deleted: [], changeCount: 0 };
  }
  const tz = timezoneOf(ctx.db);
  const scope = new RevisionScope(ctx, opts.reason ?? null, tz);
  const deleted: string[] = [];
  for (const b of v.diff.deleted) {
    ctx.softDelete(planBlocks, b.id);
    deleted.push(b.id);
  }
  const moved: { fromId: string; toId: string }[] = [];
  for (const m of v.diff.moved) {
    const old = v.rowsById.get(m.id)!;
    const row = supersede(ctx, old, m.after, scope.idFor(m.after.start_at));
    moved.push({ fromId: old.id, toId: row.id });
  }
  const created: string[] = [];
  for (const c of v.diff.created) {
    const idx = Number(c.ref.slice(4));
    const extra = v.extras.get(idx) ?? {};
    const row = ctx.insert(planBlocks, {
      taskId: c.task_id ?? null,
      title: c.title,
      projectId: c.project_id ?? null,
      startAt: c.start_at,
      endAt: c.end_at,
      kind: c.kind,
      protected: c.protected,
      calendarSource: extra.calendarSource ?? 'local',
      externalEventId: extra.externalEventId ?? null,
      externalCalendarId: extra.externalCalendarId ?? null,
      publishToGoogle: extra.publishToGoogle ?? false,
      templateId: extra.templateId ?? null,
      revisionId: scope.idFor(c.start_at),
    });
    created.push(row.id);
  }
  return { revisionIds: scope.ids(), created, moved, deleted, changeCount: v.changeCount };
}
