import { Notifier, type BlockReminder, type QuickCheckinContext } from '../capture';
import type { CommandBus } from '../bus/bus';
import type { Db } from '../db/client';
import { getPlatform } from '../platform';
import { getPreference } from '../preferences/read';
import { activeSession, describeSession, refreshTray } from '../sessions/ops';
import { localTimeOf } from '../logic';
import { pendingCheckin } from '../checkins/ops';
import { dueReminders } from './reminders';
import {
  HEARTBEAT,
  SUSPEND,
  deleteState,
  markReminderFired,
  pruneReminders,
  FIRST_SEEN,
  readState,
  writeState,
} from './state';

export type PowerEvent = 'suspend' | 'resume' | 'lock-screen' | 'unlock-screen';

export interface SchedulerDeps {
  db: Db;
  bus: CommandBus;
  now: () => Date;
  /** powerMonitor.getSystemIdleTime() in seconds (optional) */
  idleSeconds?: () => number;
  log?: (msg: string, err?: unknown) => void;
}

export interface TickReport {
  skipped?: 'suspended';
  createdCheckinId: string | null;
  missedIds: string[];
  reminders: string[];
  tray: string;
}

const fmtMin = (m: number) =>
  m >= 60 ? `${Math.floor(m / 60)}h ${m % 60 ? `${m % 60}m` : ''}`.trim() : `${m}m`;

/**
 * The tracking scheduler (SPEC §5.1): a 30 s tick (driven by the scheduler service) that writes the app
 * heartbeat, advances the check-in state machine through `scheduler_tick`, fires block reminders and
 * refreshes the tray; plus the powerMonitor hooks and launch recovery through `reconcile_gap`.
 * All decisions come from the DB, so nothing is lost on restart. Side effects (notifications, the Quick
 * Check-in window) use the capture module's Notifier over the platform (plain notification + mini window,
 * DECISIONS §1).
 */
export function createScheduler(deps: SchedulerDeps) {
  const { db, bus } = deps;
  const log = deps.log ?? ((msg, err) => console.error(`[scheduler] ${msg}`, err ?? ''));
  let suspended = false;
  let locked = false;
  let idleNudged = false;
  let running: Promise<unknown> = Promise.resolve();

  const checkinWindow = {
    async open(ctx: QuickCheckinContext) {
      const params: Record<string, string> = { reason: ctx.reason };
      if (ctx.checkinId) params.checkinId = ctx.checkinId;
      if (ctx.blockId) params.blockId = ctx.blockId;
      if (ctx.nextBlockId) params.nextBlockId = ctx.nextBlockId;
      getPlatform().openQuickCheckin(params);
    },
  };
  const notifier = new Notifier({
    createNotification: ({ title, body, silent }) => {
      let onClick: (() => void) | undefined;
      return {
        on(event, cb) {
          if (event === 'click') onClick = () => cb();
          return undefined;
        },
        show() {
          getPlatform().notify({
            title,
            body,
            ...(silent !== undefined ? { silent } : {}),
            onClick: () => onClick?.(),
          });
        },
        close() {},
      };
    },
    checkinWindow,
  });

  const tz = () => getPreference(db, 'work.timezone');

  function heartbeat(now = deps.now()): void {
    writeState(db, HEARTBEAT, now.toISOString(), now);
  }

  async function announceCheckin(checkinId: string): Promise<void> {
    const res = await bus.run('get_pending_checkin', {});
    if (!res.ok || !res.data.checkin || res.data.checkin.id !== checkinId) return;
    const c = res.data.checkin;
    const title = c.catchUp
      ? `Catch-up check-in ${localTimeOf(c.periodStart, tz())}–${localTimeOf(c.periodEnd, tz())}`
      : `Check-in ${localTimeOf(c.dueAt, tz())}`;
    const body = `Planned: ${c.planned?.title ?? 'nothing'} · Recorded ${fmtMin(c.recordedMin)} · Untracked ${fmtMin(c.untrackedMin)}`;
    await notifier.checkinDue({ checkinId, title, body });
  }

  function fireReminders(now: Date): BlockReminder[] {
    if (!getPreference(db, 'reminders.blocks')) return [];
    const due = dueReminders(db, now, tz());
    if (!due.length) return due;
    const pending = pendingCheckin(db) !== null;
    for (const r of due) {
      markReminderFired(db, r.key, now);
      notifier.blockReminder(r);
      // Unsigned build: no notification buttons, so the mini window offers Start now / Snooze / Reschedule
      // (DECISIONS §17). A pending check-in keeps the window.
      if (!pending && (r.kind === 'start_soon' || r.nextBlockId))
        void checkinWindow.open({
          reason: r.kind === 'ended' ? 'block_ended' : 'block_start_soon',
          blockId: r.kind === 'ended' && r.nextBlockId ? r.nextBlockId : r.blockId,
          ...(r.nextBlockId ? { nextBlockId: r.nextBlockId } : {}),
        });
    }
    pruneReminders(db, now);
    return due;
  }

  function idleCheck(): void {
    const limit = getPreference(db, 'tracking.idle_minutes');
    if (!deps.idleSeconds || !limit) return;
    const idle = deps.idleSeconds();
    if (idle < 60) {
      idleNudged = false;
      return;
    }
    const s = activeSession(db);
    if (idleNudged || !s || s.state !== 'running' || idle < limit * 60) return;
    idleNudged = true;
    const info = describeSession(db, s);
    getPlatform().notify({
      title: `Still on ${info.title}?`,
      body: `Idle for ${Math.floor(idle / 60)} min — the timer is still running. Pause it or answer the next check-in.`,
    });
  }

  async function tickNow(): Promise<TickReport> {
    const now = deps.now();
    if (suspended)
      return { skipped: 'suspended', createdCheckinId: null, missedIds: [], reminders: [], tray: '' };
    heartbeat(now);
    const report: TickReport = { createdCheckinId: null, missedIds: [], reminders: [], tray: '' };
    const notBefore = readState(db, FIRST_SEEN);
    const res = await bus.run('scheduler_tick', notBefore ? { notBefore } : {}, { actor: 'system' });
    if (res.ok) {
      report.createdCheckinId = res.data.createdCheckinId;
      report.missedIds = res.data.missedIds;
      if (res.data.createdCheckinId) await announceCheckin(res.data.createdCheckinId);
    } else log(`scheduler_tick failed: ${res.error.message}`);
    try {
      report.reminders = fireReminders(now).map((r) => r.key);
    } catch (err) {
      log('reminders failed', err);
    }
    if (!locked) idleCheck();
    report.tray = refreshTray(db, now);
    return report;
  }

  /** Serialises ticks/reconciles so a powerMonitor event never races the interval. */
  function serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = running.then(fn, fn);
    running = next.catch(() => undefined);
    return next;
  }

  async function reconcile(opts: { suspendedAt?: string | null; lastHeartbeatAt?: string | null }) {
    const now = deps.now();
    const input: { resumedAt: string; suspendedAt?: string; lastHeartbeatAt?: string } = {
      resumedAt: now.toISOString(),
    };
    if (opts.suspendedAt) input.suspendedAt = opts.suspendedAt;
    if (opts.lastHeartbeatAt) input.lastHeartbeatAt = opts.lastHeartbeatAt;
    if (!input.suspendedAt && !input.lastHeartbeatAt) return null;
    const res = await bus.run('reconcile_gap', input, { actor: 'system' });
    if (!res.ok) {
      log(`reconcile_gap failed: ${res.error.message}`);
      return null;
    }
    if (res.data.catchUpCheckinId) await announceCheckin(res.data.catchUpCheckinId);
    return res.data;
  }

  return {
    /** One tick (heartbeat → check-ins → reminders → idle nudge → tray). */
    tick: () => serial(tickNow),
    heartbeat,
    /** Launch recovery: the gap since the last heartbeat (crash, quit, sleep with the app closed). */
    launch: () =>
      serial(async () => {
        if (!readState(db, FIRST_SEEN)) writeState(db, FIRST_SEEN, deps.now().toISOString(), deps.now());
        const suspendedAt = readState(db, SUSPEND);
        const lastHeartbeatAt = readState(db, HEARTBEAT);
        const hb = lastHeartbeatAt && suspendedAt && suspendedAt < lastHeartbeatAt ? lastHeartbeatAt : null;
        const out = await reconcile({ suspendedAt: hb ? null : suspendedAt, lastHeartbeatAt });
        deleteState(db, SUSPEND);
        heartbeat();
        await tickNow();
        return out;
      }),
    power: (event: PowerEvent) =>
      serial(async () => {
        const now = deps.now();
        if (event === 'suspend') {
          heartbeat(now);
          writeState(db, SUSPEND, now.toISOString(), now);
          suspended = true;
          return null;
        }
        if (event === 'resume') {
          suspended = false;
          const out = await reconcile({
            suspendedAt: readState(db, SUSPEND),
            lastHeartbeatAt: readState(db, HEARTBEAT),
          });
          deleteState(db, SUSPEND);
          await tickNow();
          return out;
        }
        // Lock alone never creates a catch-up (A-14); unlocking just re-evaluates.
        locked = event === 'lock-screen';
        if (!locked) await tickNow();
        return null;
      }),
    /** Tray only (cheap; used between ticks). */
    refreshTray: () => refreshTray(db, deps.now()),
    get suspended() {
      return suspended;
    },
  };
}

export type Scheduler = ReturnType<typeof createScheduler>;

let current: Scheduler | null = null;
/** The live scheduler (set by the scheduler service; used by test hooks). */
export function setScheduler(s: Scheduler | null): void {
  current = s;
}
export function getScheduler(): Scheduler | null {
  return current;
}
