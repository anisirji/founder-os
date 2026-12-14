import { describe, expect, it, vi } from 'vitest';
import { dueBlockReminders, type ReminderBlock } from '@core/capture/notifications/blockReminders.js';
import {
  BlockReminderRunner,
  Notifier,
  type NotificationLike,
} from '@core/capture/notifications/notifier.js';
import { positionNearTray, positionUpperCenter } from '@core/capture/windows/position.js';
import {
  QUICK_CAPTURE_SPEC,
  QUICK_CHECKIN_SPEC,
  QuickCaptureWindow,
  QuickCheckinWindow,
  WINDOW_CHANNELS,
} from '@core/capture/windows/quickWindows.js';
import type { ManagedWindow, ScreenLike, WindowSpec } from '@core/capture/windows/types.js';
import { fixedClock } from './fixtures.js';

const blocks: ReminderBlock[] = [
  {
    id: 'b1',
    title: 'Interview prep',
    startAt: '2026-12-14T04:30:00Z',
    endAt: '2026-12-14T05:30:00Z',
    kind: 'flexible',
  },
  {
    id: 'b2',
    title: 'Recruiter follow-ups',
    startAt: '2026-12-14T05:30:00Z',
    endAt: '2026-12-14T06:00:00Z',
    kind: 'flexible',
  },
  {
    id: 'lunch',
    title: 'Lunch',
    startAt: '2026-12-14T07:00:00Z',
    endAt: '2026-12-14T07:45:00Z',
    kind: 'break',
  },
];
const tz = { timeZone: 'Asia/Kolkata' };

describe('block reminders', () => {
  it('fires 5 min before start', () => {
    const r = dueBlockReminders(blocks, new Date('2026-12-14T04:25:10Z'), new Set(), tz);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({
      kind: 'start_soon',
      blockId: 'b1',
      title: 'Interview prep starts in 5 min',
      body: '10:00–11:00',
    });
  });

  it('fires at end with the next block as a switch suggestion', () => {
    const r = dueBlockReminders(blocks, new Date('2026-12-14T05:30:20Z'), new Set(), tz);
    const ended = r.find((x) => x.kind === 'ended')!;
    expect(ended.title).toBe('Interview prep ended — switch to Recruiter follow-ups?');
    expect(ended.nextBlockId).toBe('b2');
    expect(ended.body).toBe('Next: Recruiter follow-ups at 11:00');
  });

  it('end without a following block', () => {
    const r = dueBlockReminders(blocks, new Date('2026-12-14T06:00:30Z'), new Set(), tz);
    expect(r).toEqual([
      expect.objectContaining({ kind: 'ended', blockId: 'b2', title: 'Recruiter follow-ups ended' }),
    ]);
  });

  it('dedupes by key, drops stale ones after sleep, skips breaks', () => {
    const now = new Date('2026-12-14T04:25:10Z');
    const first = dueBlockReminders(blocks, now, new Set());
    expect(dueBlockReminders(blocks, now, new Set(first.map((r) => r.key)))).toEqual([]);
    expect(dueBlockReminders(blocks, new Date('2026-12-14T05:40:00Z'), new Set())).toEqual([]); // 10 min late
    expect(dueBlockReminders(blocks, new Date('2026-12-14T06:55:00Z'), new Set())).toEqual([]); // lunch break
  });

  it('a moved block gets a fresh reminder', () => {
    const now = new Date('2026-12-14T04:25:10Z');
    const fired = new Set(dueBlockReminders(blocks, now, new Set()).map((r) => r.key));
    const moved = blocks.map((b) => (b.id === 'b1' ? { ...b, startAt: '2026-12-14T04:31:00Z' } : b));
    expect(dueBlockReminders(moved, new Date('2026-12-14T04:26:10Z'), fired)).toHaveLength(1);
  });
});

function fakeNotifications() {
  const shown: Array<{ title: string; body: string; click: () => void }> = [];
  const factory = ({ title, body }: { title: string; body: string }): NotificationLike => {
    const handlers: Record<string, (...a: unknown[]) => void> = {};
    return {
      on: (ev, cb) => (handlers[ev] = cb),
      close: () => {},
      show: () => shown.push({ title, body, click: () => handlers.click?.() }),
    };
  };
  return { shown, factory };
}

describe('Notifier', () => {
  it('check-in: plain notification + mini window opened without focus; click focuses', async () => {
    const { shown, factory } = fakeNotifications();
    const open = vi.fn(async () => {});
    const n = new Notifier({ createNotification: factory, checkinWindow: { open } });
    await n.checkinDue({ checkinId: 'c1', body: 'Planned: Interview prep · Untracked 25m' });
    expect(shown[0]).toMatchObject({ title: 'Check-in' });
    expect(open).toHaveBeenCalledWith({ reason: 'checkin_due', checkinId: 'c1' }, { focus: false });
    shown[0]!.click();
    expect(open).toHaveBeenLastCalledWith({ reason: 'notification_click', checkinId: 'c1' }, { focus: true });
  });

  it('block reminder click opens the mini window with block context', () => {
    const { shown, factory } = fakeNotifications();
    const open = vi.fn(async () => {});
    const n = new Notifier({ createNotification: factory, checkinWindow: { open } });
    n.blockReminder({
      key: 'k',
      kind: 'ended',
      blockId: 'b1',
      nextBlockId: 'b2',
      title: 't',
      body: 'b',
      dueAt: new Date(),
    });
    shown[0]!.click();
    expect(open).toHaveBeenCalledWith(
      { reason: 'block_ended', blockId: 'b1', nextBlockId: 'b2' },
      { focus: true },
    );
  });

  it('unsupported notifications → false, no throw', () => {
    const n = new Notifier({
      createNotification: vi.fn(),
      isSupported: () => false,
      checkinWindow: { open: vi.fn() },
    });
    expect(n.notify('a', 'b')).toBe(false);
  });

  it('BlockReminderRunner fires each reminder once across ticks', async () => {
    const clock = fixedClock('2026-12-14T04:25:10Z');
    const blockReminder = vi.fn();
    const runner = new BlockReminderRunner({ notifier: { blockReminder }, getBlocks: () => blocks, clock });
    expect(await runner.tick()).toHaveLength(1);
    clock.advance(30_000);
    expect(await runner.tick()).toHaveLength(0);
    expect(blockReminder).toHaveBeenCalledTimes(1);
  });
});

describe('window positioning', () => {
  const workArea = { x: 0, y: 25, width: 1440, height: 875 };
  it('centres the check-in window under the tray icon, clamped', () => {
    expect(
      positionNearTray({ width: 360, height: 220 }, workArea, { x: 1100, y: 0, width: 24, height: 24 }),
    ).toEqual({ x: 932, y: 31 });
    expect(
      positionNearTray({ width: 360, height: 220 }, workArea, { x: 1420, y: 0, width: 24, height: 24 }),
    ).toEqual({ x: 1068, y: 31 });
  });
  it('falls back to the top-right without usable tray bounds', () => {
    expect(
      positionNearTray({ width: 360, height: 220 }, workArea, { x: 0, y: 0, width: 0, height: 0 }),
    ).toEqual({ x: 1068, y: 37 });
    expect(positionNearTray({ width: 360, height: 220 }, workArea, null)).toEqual({ x: 1068, y: 37 });
  });
  it('quick capture sits upper-centre', () => {
    expect(positionUpperCenter({ width: 560, height: 132 }, workArea)).toEqual({ x: 440, y: 200 });
  });
});

describe('utility windows', () => {
  function fakeWindowFactory() {
    const created: WindowSpec[] = [];
    const wins: Array<
      ManagedWindow & {
        visible: boolean;
        sent: unknown[][];
        blur?: () => void;
        closed?: () => void;
        destroyed: boolean;
      }
    > = [];
    const factory = (spec: WindowSpec) => {
      created.push(spec);
      const w = {
        visible: false,
        destroyed: false,
        sent: [] as unknown[][],
        blur: undefined as undefined | (() => void),
        closed: undefined as undefined | (() => void),
        show: () => (w.visible = true),
        showInactive: vi.fn(() => (w.visible = true)),
        focus: vi.fn(),
        hide: () => (w.visible = false),
        close: () => {
          w.destroyed = true;
          w.closed?.();
        },
        isDestroyed: () => w.destroyed,
        isVisible: () => w.visible,
        setPosition: vi.fn(),
        send: (...a: unknown[]) => w.sent.push(a),
        onBlur: (cb: () => void) => (w.blur = cb),
        onClosed: (cb: () => void) => (w.closed = cb),
        ready: async () => {},
      };
      wins.push(w);
      return w;
    };
    return { created, wins, factory };
  }
  const screen: ScreenLike = {
    getCursorScreenPoint: () => ({ x: 10, y: 10 }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 25, width: 1440, height: 875 } }),
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 25, width: 1440, height: 875 } }),
  };

  it('specs: check-in is 360×220 always-on-top; quick capture is a small always-on-top box', () => {
    expect(QUICK_CHECKIN_SPEC).toMatchObject({ width: 360, height: 220, alwaysOnTop: true, frame: false });
    expect(QUICK_CAPTURE_SPEC).toMatchObject({ alwaysOnTop: true, frame: false, resizable: false });
    expect(QUICK_CAPTURE_SPEC.width * QUICK_CAPTURE_SPEC.height).toBeLessThan(100_000);
  });

  it('quick capture toggles, resets the box, hides on blur, recreates after close', async () => {
    const f = fakeWindowFactory();
    const qc = new QuickCaptureWindow({ createWindow: f.factory, screen });
    await qc.toggle();
    expect(f.wins[0]!.visible).toBe(true);
    expect(f.wins[0]!.sent).toEqual([[WINDOW_CHANNELS.quickCaptureReset]]);
    await qc.toggle();
    expect(f.wins[0]!.visible).toBe(false);
    await qc.show();
    f.wins[0]!.blur!();
    expect(f.wins[0]!.visible).toBe(false);
    f.wins[0]!.close();
    await qc.show();
    expect(f.created).toHaveLength(2);
  });

  it('quick check-in opens inactive near the tray and refreshes context', async () => {
    const f = fakeWindowFactory();
    const ci = new QuickCheckinWindow({
      createWindow: f.factory,
      screen,
      getTrayBounds: () => ({ x: 1100, y: 0, width: 24, height: 24 }),
    });
    await ci.open({ reason: 'checkin_due', checkinId: 'c1' });
    const w = f.wins[0]!;
    expect(w.showInactive).toHaveBeenCalled();
    expect(w.focus).not.toHaveBeenCalled();
    expect(w.setPosition).toHaveBeenCalledWith(932, 31);
    await ci.open({ reason: 'notification_click', checkinId: 'c1' }, { focus: true });
    expect(w.focus).toHaveBeenCalled();
    expect(w.sent.at(-1)).toEqual([
      WINDOW_CHANNELS.quickCheckinContext,
      { reason: 'notification_click', checkinId: 'c1' },
    ]);
    expect(f.created).toHaveLength(1);
  });
});
