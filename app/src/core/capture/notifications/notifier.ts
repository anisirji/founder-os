import { silentLogger, systemClock, type Clock, type Logger } from '../types.js';
import type { QuickCheckinContext } from '../windows/quickWindows.js';
import {
  dueBlockReminders,
  pruneFired,
  type BlockReminder,
  type ReminderBlock,
  type ReminderOptions,
} from './blockReminders.js';

/** Subset of an Electron Notification instance. */
export interface NotificationLike {
  show(): void;
  close(): void;
  on(event: 'click' | 'close' | 'failed', cb: (...args: unknown[]) => void): unknown;
}

/**
 * Creates a plain notification. Unsigned build (DECISIONS #1): no `actions`,
 * no `hasReply` — macOS drops them for ad-hoc signed apps.
 */
export type NotificationFactory = (opts: {
  title: string;
  body: string;
  silent?: boolean;
}) => NotificationLike;

export interface CheckinOpener {
  open(context: QuickCheckinContext, opts?: { focus?: boolean }): Promise<void>;
}

export interface NotifierDeps {
  createNotification: NotificationFactory;
  /** Notification.isSupported(). */
  isSupported?: () => boolean;
  checkinWindow: CheckinOpener;
  logger?: Logger;
}

/**
 * Plain notifications + Quick Check-in window. Keeps references to shown
 * notifications so their click handlers survive GC (a known Electron issue).
 */
export class Notifier {
  private readonly live = new Set<NotificationLike>();
  private readonly logger: Logger;

  constructor(private readonly deps: NotifierDeps) {
    this.logger = deps.logger ?? silentLogger;
  }

  /** Generic toast. Returns false if notifications are unsupported. */
  notify(title: string, body: string, onClick?: () => void, opts: { silent?: boolean } = {}): boolean {
    if (this.deps.isSupported && !this.deps.isSupported()) {
      this.logger.warn('notifications not supported', { title });
      return false;
    }
    let n: NotificationLike;
    try {
      n = this.deps.createNotification({
        title,
        body,
        ...(opts.silent !== undefined ? { silent: opts.silent } : {}),
      });
    } catch (err) {
      this.logger.warn('notification create failed', { error: String(err) });
      return false;
    }
    this.live.add(n);
    const release = () => this.live.delete(n);
    n.on('click', () => {
      release();
      try {
        onClick?.();
      } catch (err) {
        this.logger.error('notification click handler failed', { error: String(err) });
      }
    });
    n.on('close', release);
    n.on('failed', (...args) => {
      release();
      this.logger.warn('notification failed', { error: String(args[1] ?? args[0]) });
    });
    // Cap retained notifications (Notification Center may never emit close).
    if (this.live.size > 50) {
      const oldest = this.live.values().next().value;
      if (oldest) this.live.delete(oldest);
    }
    n.show();
    return true;
  }

  /**
   * A check-in is due: plain notification AND the mini window opened without
   * stealing focus (unsigned builds can't rely on notification actions).
   * Clicking the notification focuses the window.
   */
  async checkinDue(input: { checkinId: string; title?: string; body: string }): Promise<void> {
    const ctx: QuickCheckinContext = { reason: 'checkin_due', checkinId: input.checkinId };
    this.notify(input.title ?? 'Check-in', input.body, () => {
      void this.deps.checkinWindow.open({ ...ctx, reason: 'notification_click' }, { focus: true });
    });
    await this.deps.checkinWindow.open(ctx, { focus: false });
  }

  blockReminder(r: BlockReminder): void {
    const ctx: QuickCheckinContext = {
      reason: r.kind === 'ended' ? 'block_ended' : 'block_start_soon',
      blockId: r.blockId,
      ...(r.nextBlockId ? { nextBlockId: r.nextBlockId } : {}),
    };
    this.notify(r.title, r.body, () => {
      void this.deps.checkinWindow.open(ctx, { focus: true });
    });
  }
}

export interface BlockReminderRunnerDeps {
  notifier: Pick<Notifier, 'blockReminder'>;
  /** Plan blocks overlapping [from, to] (current revision only, not superseded). */
  getBlocks: (from: Date, to: Date) => Promise<ReminderBlock[]> | ReminderBlock[];
  /** False → suppress (e.g. reminders disabled in Settings, or Do-not-disturb). */
  enabled?: () => boolean;
  clock?: Clock;
  logger?: Logger;
  options?: ReminderOptions & { timeZone?: string };
}

/** Call tick() from the 30 s scheduler loop and on powerMonitor 'resume'. */
export class BlockReminderRunner {
  private readonly fired = new Map<string, number>();
  private readonly clock: Clock;
  private readonly logger: Logger;

  constructor(private readonly deps: BlockReminderRunnerDeps) {
    this.clock = deps.clock ?? systemClock;
    this.logger = deps.logger ?? silentLogger;
  }

  async tick(): Promise<BlockReminder[]> {
    if (this.deps.enabled && !this.deps.enabled()) return [];
    const now = this.clock.now();
    const lead = this.deps.options?.leadMs ?? 5 * 60_000;
    const look = this.deps.options?.nextWithinMs ?? 15 * 60_000;
    let blocks: ReminderBlock[];
    try {
      blocks = await this.deps.getBlocks(
        new Date(now.getTime() - 60 * 60_000),
        new Date(now.getTime() + lead + look + 60_000),
      );
    } catch (err) {
      this.logger.warn('getBlocks failed', { error: String(err) });
      return [];
    }
    const firedKeys = new Set(this.fired.keys());
    const due = dueBlockReminders(blocks, now, firedKeys, this.deps.options);
    for (const r of due) {
      this.fired.set(r.key, now.getTime());
      this.deps.notifier.blockReminder(r);
    }
    pruneFired(this.fired, now);
    return due;
  }
}
