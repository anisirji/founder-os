import { isNull } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand, type Ctx } from '../../bus/types';
import { CHECKIN_RESPONSE_KINDS, checkins, projects, tasks } from '../../db/schema';
import { isoInstant } from '../../activity/rows';
import { recordInterval } from '../../activity/record';
import { pendingCheckin, plannedUntracked, prefillFor, type CheckinRow } from '../../checkins/ops';
import { parseCorrectionText } from '../../checkins/correctionText';
import { checkpointRunningSession } from '../../sessions/ops';
import { getPreference } from '../../preferences/read';
import { getPlatform } from '../../platform';

const intervalInput = z
  .object({
    startAt: isoInstant(),
    endAt: isoInstant(),
    projectId: z.string().min(1).nullish(),
    taskId: z.string().min(1).nullish(),
    label: z.string().max(300).nullish(),
    isWork: z.boolean().default(true),
  })
  .refine((v) => Date.parse(v.endAt) > Date.parse(v.startAt), {
    message: 'endAt must be after startAt',
    path: ['endAt'],
  });

const text = () => z.string().trim().max(2000).optional();

/**
 * Answer a check-in (SPEC §5.2, DECISIONS §17). Kinds:
 * - `on_plan` / `confirm` / `done`: the untracked minutes inside planned work blocks become confirmed time
 *   for those blocks (timer evidence is kept as is). `done` = "Already done"; the UI completes the task.
 * - `other`: "Something else" — with `projectId`/`taskId` the untracked minutes become confirmed time for it;
 *   with only text it is parsed locally ("11:45–12:15 Learning hotfix"), else stored raw for AI.
 * - `correct` / `voice`: explicit `intervals` are written as confirmed; `rawText` is parsed locally or stored
 *   raw with `needsInterpretation` for agent C's `interpret_checkin` (which calls this command again with
 *   intervals). Nothing AI-derived is written here.
 * - `break` / `not_working`: the untracked minutes become confirmed non-work time.
 * Written intervals carry `checkin_id`; overlaps are trimmed (newest evidence wins) in the same batch.
 */
const command = defineCommand({
  name: 'record_checkin',
  description:
    'Answer the pending check-in: on plan, something else, break, not working, already done, or a correction with intervals.',
  input: z
    .object({
      checkinId: z.string().min(1).optional(),
      kind: z.enum(CHECKIN_RESPONSE_KINDS),
      /** "What are you doing?" */
      doingText: text(),
      /** "What next?" */
      nextIntent: text(),
      /** free text / transcript of a correction or voice reply */
      rawText: text(),
      projectId: z.string().min(1).optional(),
      taskId: z.string().min(1).optional(),
      intervals: z.array(intervalInput).max(50).optional(),
      /** edited period start (SPEC §5.2 "editable"); also used with periodEnd when there is no check-in row */
      periodStart: isoInstant().optional(),
      periodEnd: isoInstant().optional(),
      /** optional one-line AI feedback (DECISIONS §17) */
      aiFeedback: z.string().trim().max(300).optional(),
    })
    .refine((v) => !v.periodStart || !v.periodEnd || Date.parse(v.periodEnd) > Date.parse(v.periodStart), {
      message: 'periodEnd must be after periodStart',
      path: ['periodEnd'],
    }),
  output: z.object({
    checkinId: z.string(),
    status: z.literal('answered'),
    responseKind: z.enum(CHECKIN_RESPONSE_KINDS),
    intervalIds: z.array(z.string()),
    trimmed: z.number().int(),
    needsInterpretation: z.boolean(),
  }),
  mutates: true,
  exposeToAi: true,
  // SPEC §11 lists record_checkin as an MCP tool; the MCP owner flips exposeToMcp (tests/unit/mcp pins the list)
  run(ctx, input) {
    const c = findCheckin(ctx, input);
    const periodStart = input.periodStart ?? c.periodStart;
    const periodEnd = input.periodEnd ?? c.periodEnd;
    if (Date.parse(periodEnd) <= Date.parse(periodStart))
      throw new CommandError('validation_error', 'periodStart must be before the period end', 'periodStart');
    const period = { start_at: periodStart, end_at: periodEnd };

    // A running timer's time so far is written first, so this answer is the newer evidence.
    checkpointRunningSession(ctx);
    const untracked = prefillFor(ctx.db, period, ctx.now).untracked_ranges;

    const written: string[] = [];
    let trimmed = 0;
    const write = (iv: {
      start_at: string;
      end_at: string;
      project_id: string | null;
      task_id?: string | null;
      label: string | null;
      is_work: boolean;
    }) => {
      if (iv.project_id) ctx.getOrThrow(projects, iv.project_id);
      if (iv.task_id) ctx.getOrThrow(tasks, iv.task_id);
      const r = recordInterval(ctx, {
        ...iv,
        task_id: iv.task_id ?? null,
        source: 'confirmed',
        checkin_id: c.id,
        session_id: null,
      });
      written.push(...r.ids);
      trimmed += r.trims.length;
    };

    let needsInterpretation = false;
    const kind = input.kind;
    const freeText = input.rawText ?? (kind === 'other' ? input.doingText : undefined);

    if (input.intervals?.length) {
      for (const iv of input.intervals)
        write({
          start_at: iv.startAt,
          end_at: iv.endAt,
          project_id: iv.projectId ?? (iv.taskId ? ctx.getOrThrow(tasks, iv.taskId).projectId : null),
          task_id: iv.taskId ?? null,
          label: iv.label ?? null,
          is_work: iv.isWork,
        });
    } else if (kind === 'on_plan' || kind === 'confirm' || kind === 'done') {
      for (const { range, block } of plannedUntracked(ctx.db, period, untracked))
        write({
          ...range,
          project_id: block.project_id,
          task_id: block.task_id ?? null,
          label: block.title,
          is_work: true,
        });
    } else if (kind === 'break' || kind === 'not_working') {
      const label = kind === 'break' ? 'Break' : 'Not working';
      for (const r of untracked)
        write({ ...r, project_id: null, label: input.doingText ?? label, is_work: false });
    } else if (kind === 'other' && (input.projectId || input.taskId)) {
      const projectId = input.projectId ?? ctx.getOrThrow(tasks, input.taskId!).projectId;
      for (const r of untracked)
        write({
          ...r,
          project_id: projectId,
          task_id: input.taskId ?? null,
          label: input.doingText ?? null,
          is_work: true,
        });
    } else if (freeText) {
      const parsed = parseCorrectionText(freeText, {
        period,
        timezone: getPreference(ctx.db, 'work.timezone'),
        projects: ctx.db.select().from(projects).where(isNull(projects.deletedAt)).all(),
      });
      if (parsed) for (const p of parsed) write(p);
      else needsInterpretation = true;
    } else if (kind === 'correct' || kind === 'voice' || kind === 'other') {
      throw new CommandError(
        'validation_error',
        'Give intervals, a project or a few words about what you did',
        'rawText',
      );
    }

    ctx.update(checkins, c.id, {
      status: 'answered',
      responseKind: kind,
      rawText: input.rawText ?? c.rawText,
      doingText: input.doingText ?? c.doingText,
      nextIntent: input.nextIntent ?? c.nextIntent,
      aiFeedback: input.aiFeedback ?? c.aiFeedback,
      answeredAt: ctx.nowIso,
      periodStart,
      periodEnd,
      needsInterpretation,
    });
    ctx.emit('checkin:answered', { checkinId: c.id, needsInterpretation });
    ctx.afterCommit(() => getPlatform().closeQuickCheckin());
    return {
      checkinId: c.id,
      status: 'answered' as const,
      responseKind: kind,
      intervalIds: written,
      trimmed,
      needsInterpretation,
    };
  },
});

function findCheckin(
  ctx: Ctx,
  input: { checkinId?: string | undefined; periodStart?: string | undefined; periodEnd?: string | undefined },
): CheckinRow {
  if (input.checkinId) {
    const c = ctx.getOrThrow(checkins, input.checkinId);
    const reopenable = c.status === 'answered' && c.needsInterpretation;
    if (c.status !== 'pending' && c.status !== 'missed' && !reopenable)
      throw new CommandError('conflict', `Check-in is already ${c.status}`);
    return c;
  }
  const pending = ctx.actor === 'import' ? null : pendingCheckin(ctx.db);
  if (pending) return pending;
  if (input.periodStart && input.periodEnd) {
    // No check-in row (import, manual log): create one for the given period.
    return ctx.insert(checkins, {
      dueAt: input.periodEnd,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      status: 'answered',
      answeredAt: ctx.nowIso,
    });
  }
  throw new CommandError('not_found', 'No pending check-in');
}

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    record_checkin: typeof command;
  }
}

declare module '@shared/events' {
  interface AniEvents {
    'checkin:answered': { checkinId: string; needsInterpretation: boolean };
  }
}
