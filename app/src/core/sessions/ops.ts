import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { ActivityInterval } from '../logic';
import type { Ctx } from '../bus/types';
import { CommandError } from '../bus/types';
import type { Db } from '../db/client';
import { goals, projects, sessions, tasks } from '../db/schema';
import { recordInterval } from '../activity/record';
import { getPlatform } from '../platform';

export type SessionRow = typeof sessions.$inferSelect;

/**
 * Session model (SPEC §3, §5):
 * - At most one session is `running` (DB partial unique index) and this domain also keeps at most one
 *   `running|paused` session: starting a new one stops the old one first.
 * - A running session writes its timer evidence as `activity_intervals(source=timer)` per segment: on
 *   pause, stop, switch, and whenever someone else records time (checkpoint), so a later confirmed answer
 *   never gets overwritten by an older timer segment. `resumed_at` is where the current segment began.
 * - The live part of a running segment is shown as a provisional interval (never stored).
 */

/** The running or paused session (null when idle). */
export function activeSession(db: Db): SessionRow | null {
  return (
    db
      .select()
      .from(sessions)
      .where(and(isNull(sessions.deletedAt), inArray(sessions.state, ['running', 'paused'])))
      .orderBy(desc(sessions.startedAt))
      .get() ?? null
  );
}

export function segmentStart(s: SessionRow): string {
  return s.resumedAt ?? s.startedAt;
}

/** Net elapsed seconds (excluding pauses) at `now`. */
export function elapsedSeconds(s: SessionRow, now: Date): number {
  const end = s.endedAt ? Date.parse(s.endedAt) : now.getTime();
  const pausedNow =
    s.state === 'paused' && s.pausedAt ? Math.max(0, now.getTime() - Date.parse(s.pausedAt)) : 0;
  return Math.max(0, Math.floor((end - Date.parse(s.startedAt) - s.pausedMs - pausedNow) / 1000));
}

export interface SessionInfo {
  title: string;
  projectId: string | null;
  taskId: string | null;
  estimateMin: number | null;
  doneWhen: string | null;
  goalTitle: string | null;
  projectName: string | null;
}

export function describeSession(db: Db, s: Pick<SessionRow, 'taskId' | 'projectId' | 'label'>): SessionInfo {
  const task = s.taskId ? db.select().from(tasks).where(eq(tasks.id, s.taskId)).get() : undefined;
  const projectId = s.projectId ?? task?.projectId ?? null;
  const project = projectId ? db.select().from(projects).where(eq(projects.id, projectId)).get() : undefined;
  const goal = task?.goalId ? db.select().from(goals).where(eq(goals.id, task.goalId)).get() : undefined;
  return {
    title: s.label ?? task?.title ?? project?.name ?? 'Untitled session',
    projectId,
    taskId: s.taskId ?? null,
    estimateMin: task?.estimateMin ?? null,
    doneWhen: task?.doneWhen ?? null,
    goalTitle: goal?.title ?? null,
    projectName: project?.name ?? null,
  };
}

/** Provisional timer interval for the live part of a running segment (id `provisional:<sessionId>`). */
export function provisionalInterval(db: Db, s: SessionRow | null, now: Date): ActivityInterval | null {
  if (!s || s.state !== 'running') return null;
  const start = segmentStart(s);
  if (now.getTime() <= Date.parse(start)) return null;
  const info = describeSession(db, s);
  return {
    id: `provisional:${s.id}`,
    start_at: start,
    end_at: now.toISOString(),
    project_id: info.projectId,
    task_id: s.taskId,
    label: info.title,
    source: 'timer',
    is_work: true,
    session_id: s.id,
  };
}

/** Writes the running segment [segmentStart, end) as a timer interval. Returns the new interval ids. */
function writeSegment(ctx: Ctx, s: SessionRow, endIso: string): string[] {
  const start = segmentStart(s);
  if (Date.parse(endIso) <= Date.parse(start)) return [];
  const info = describeSession(ctx.db, s);
  return recordInterval(ctx, {
    start_at: start,
    end_at: endIso,
    project_id: info.projectId,
    task_id: s.taskId,
    label: info.title,
    source: 'timer',
    is_work: true,
    checkin_id: null,
    session_id: s.id,
  }).ids;
}

/** Stops a running/paused session at `endIso` (default now), writing its last timer segment. */
export function stopSessionAt(ctx: Ctx, s: SessionRow, endIso: string = ctx.nowIso): SessionRow {
  if (s.state === 'stopped') throw new CommandError('conflict', 'Session is already stopped');
  const end = new Date(Math.max(Date.parse(endIso), Date.parse(s.startedAt))).toISOString();
  let pausedMs = s.pausedMs;
  if (s.state === 'running') {
    writeSegment(ctx, s, end);
  } else if (s.pausedAt) {
    pausedMs += Math.max(0, Date.parse(end) - Date.parse(s.pausedAt));
  }
  const row = ctx.update(sessions, s.id, {
    state: 'stopped',
    endedAt: end,
    pausedAt: null,
    pausedMs,
    heartbeatAt: end,
  });
  ctx.afterCommit(() => refreshTrayFromCtx(ctx));
  return row;
}

export function pauseSessionAt(ctx: Ctx, s: SessionRow): SessionRow {
  if (s.state !== 'running') throw new CommandError('conflict', 'No running session to pause');
  writeSegment(ctx, s, ctx.nowIso);
  const row = ctx.update(sessions, s.id, { state: 'paused', pausedAt: ctx.nowIso, heartbeatAt: ctx.nowIso });
  ctx.afterCommit(() => refreshTrayFromCtx(ctx));
  return row;
}

export function resumeSessionAt(ctx: Ctx, s: SessionRow): SessionRow {
  if (s.state !== 'paused') throw new CommandError('conflict', 'Session is not paused');
  const pausedFor = s.pausedAt ? Math.max(0, ctx.now.getTime() - Date.parse(s.pausedAt)) : 0;
  const row = ctx.update(sessions, s.id, {
    state: 'running',
    pausedAt: null,
    pausedMs: s.pausedMs + pausedFor,
    resumedAt: ctx.nowIso,
    heartbeatAt: ctx.nowIso,
  });
  ctx.afterCommit(() => refreshTrayFromCtx(ctx));
  return row;
}

/**
 * Writes the running segment up to now and starts a new segment, so evidence recorded by someone else
 * (check-in answer, record_activity) is newer than the timer and wins the overlap invariant correctly.
 */
export function checkpointRunningSession(ctx: Ctx): void {
  const s = activeSession(ctx.db);
  if (!s || s.state !== 'running') return;
  if (ctx.now.getTime() <= Date.parse(segmentStart(s))) return;
  writeSegment(ctx, s, ctx.nowIso);
  ctx.update(sessions, s.id, { resumedAt: ctx.nowIso, heartbeatAt: ctx.nowIso });
}

export interface StartInput {
  taskId?: string | undefined;
  projectId?: string | undefined;
  label?: string | undefined;
}

export function startSessionNow(
  ctx: Ctx,
  input: StartInput,
): { session: SessionRow; stoppedId: string | null } {
  let projectId = input.projectId ?? null;
  if (input.taskId) {
    const task = ctx.getOrThrow(tasks, input.taskId);
    projectId = projectId ?? task.projectId;
  }
  if (projectId) ctx.getOrThrow(projects, projectId);
  if (!input.taskId && !projectId && !input.label?.trim())
    throw new CommandError('validation_error', 'Pick a task, a project or give a label', 'taskId');
  const current = activeSession(ctx.db);
  let stoppedId: string | null = null;
  if (current) {
    stopSessionAt(ctx, current);
    stoppedId = current.id;
  }
  const session = ctx.insert(sessions, {
    taskId: input.taskId ?? null,
    projectId,
    label: input.label?.trim() || null,
    startedAt: ctx.nowIso,
    resumedAt: ctx.nowIso,
    heartbeatAt: ctx.nowIso,
    state: 'running',
    pausedMs: 0,
  });
  ctx.afterCommit(() => refreshTrayFromCtx(ctx));
  return { session, stoppedId };
}

// ------------------------------------------------------------------ tray

/** "0:35" (h:mm) */
export function formatTrayElapsed(sec: number): string {
  const m = Math.floor(sec / 60);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

const MAX_TRAY_TITLE = 28;

/** Menu-bar title + dropdown status (SPEC §5.1, DECISIONS §18): "▶ Interview prep 0:35". */
export function refreshTray(db: Db, now: Date): string {
  const platform = getPlatform();
  const s = activeSession(db);
  if (!s) {
    platform.setTrayTitle('');
    platform.setTrayStatus({ currentTask: null, elapsed: null, running: false });
    return '';
  }
  const info = describeSession(db, s);
  const elapsed = formatTrayElapsed(elapsedSeconds(s, now));
  const name =
    info.title.length > MAX_TRAY_TITLE ? `${info.title.slice(0, MAX_TRAY_TITLE - 1)}…` : info.title;
  const title = `${s.state === 'running' ? '▶' : '⏸'} ${name} ${elapsed}`;
  const est = info.estimateMin ? ` / ${formatTrayElapsed(info.estimateMin * 60)}` : '';
  platform.setTrayTitle(title);
  platform.setTrayStatus({
    currentTask: info.title,
    elapsed: `${elapsed}${est}`,
    running: s.state === 'running',
  });
  return title;
}

function refreshTrayFromCtx(ctx: Ctx): void {
  // ctx.db is the (committed) transaction handle; reads after commit go through the same connection.
  try {
    refreshTray(ctx.db, ctx.now);
  } catch {
    /* tray is cosmetic; never fail a command */
  }
}
