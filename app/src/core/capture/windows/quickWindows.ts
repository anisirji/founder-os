import { silentLogger, type Logger } from '../types.js';
import { positionNearTray, positionUpperCenter } from './position.js';
import type { ManagedWindow, Rect, ScreenLike, WindowFactory, WindowSpec } from './types.js';

/** IPC channels main → renderer for the utility windows. */
export const WINDOW_CHANNELS = {
  quickCaptureReset: 'quick-capture:reset',
  quickCheckinContext: 'quick-checkin:context',
} as const;

/**
 * Quick-capture popup (⌥⇧Space): small, frameless, always-on-top text box.
 * Renderer route `/quick-capture`: one autofocused textarea; ↩ saves via
 * window.ani.run('capture_text', { text, source: 'quick_capture' }), ⇧↩ newline,
 * Esc hides. Main hides it after a successful save and on blur.
 */
export const QUICK_CAPTURE_SPEC: WindowSpec = {
  role: 'quick-capture',
  route: '/quick-capture',
  title: 'Quick capture',
  width: 560,
  height: 132,
  frame: false,
  resizable: false,
  movable: true,
  alwaysOnTop: true,
  alwaysOnTopLevel: 'pop-up-menu',
  visibleOnAllWorkspaces: true,
  skipTaskbar: true,
  fullscreenable: false,
  minimizable: false,
  maximizable: false,
  backgroundThrottling: true,
  transparent: true,
  vibrancy: 'popover',
};

/**
 * Quick Check-in mini window (DECISIONS #1): 360×220, always on top, opened
 * for every check-in (notifications have no action buttons when unsigned)
 * and when a notification is clicked. Route `/quick-checkin`.
 */
export const QUICK_CHECKIN_SPEC: WindowSpec = {
  role: 'quick-checkin',
  route: '/quick-checkin',
  title: 'Check-in',
  width: 360,
  height: 220,
  frame: false,
  resizable: false,
  movable: true,
  alwaysOnTop: true,
  alwaysOnTopLevel: 'floating',
  visibleOnAllWorkspaces: true,
  skipTaskbar: true,
  fullscreenable: false,
  minimizable: false,
  maximizable: false,
  backgroundThrottling: true,
  vibrancy: 'hud',
};

/** Reuses one window; recreates it if it was closed. */
class SingleWindow {
  private win: ManagedWindow | null = null;
  constructor(
    private readonly factory: WindowFactory,
    private readonly spec: WindowSpec,
    private readonly onCreate?: (w: ManagedWindow) => void,
  ) {}

  get current(): ManagedWindow | null {
    return this.win && !this.win.isDestroyed() ? this.win : null;
  }

  get(spec?: Partial<WindowSpec>): ManagedWindow {
    const existing = this.current;
    if (existing) return existing;
    const w = this.factory({ ...this.spec, ...spec });
    w.onClosed(() => {
      if (this.win === w) this.win = null;
    });
    this.onCreate?.(w);
    this.win = w;
    return w;
  }

  destroy(): void {
    this.current?.close();
    this.win = null;
  }
}

export interface QuickCaptureDeps {
  createWindow: WindowFactory;
  screen: ScreenLike;
  logger?: Logger;
  /** Hide when focus leaves the popup (default true). */
  hideOnBlur?: boolean;
}

export class QuickCaptureWindow {
  private readonly holder: SingleWindow;
  private readonly logger: Logger;

  constructor(private readonly deps: QuickCaptureDeps) {
    this.logger = deps.logger ?? silentLogger;
    this.holder = new SingleWindow(deps.createWindow, QUICK_CAPTURE_SPEC, (w) => {
      if (deps.hideOnBlur !== false) w.onBlur(() => w.hide());
    });
  }

  /** Hotkey handler: show on the display under the cursor, or hide if already visible. */
  async toggle(): Promise<void> {
    const cur = this.holder.current;
    if (cur && cur.isVisible()) {
      cur.hide();
      return;
    }
    await this.show();
  }

  async show(): Promise<void> {
    const { workArea } = this.deps.screen.getDisplayNearestPoint(this.deps.screen.getCursorScreenPoint());
    const pos = positionUpperCenter(QUICK_CAPTURE_SPEC, workArea);
    const w = this.holder.get(pos);
    w.setPosition(pos.x, pos.y);
    await w.ready();
    w.send(WINDOW_CHANNELS.quickCaptureReset);
    w.show();
    w.focus();
    this.logger.debug('quick capture shown');
  }

  hide(): void {
    this.holder.current?.hide();
  }

  destroy(): void {
    this.holder.destroy();
  }
}

export interface QuickCheckinContext {
  reason: 'checkin_due' | 'notification_click' | 'block_start_soon' | 'block_ended' | 'manual';
  checkinId?: string;
  blockId?: string;
  nextBlockId?: string;
}

export interface QuickCheckinDeps {
  createWindow: WindowFactory;
  screen: ScreenLike;
  /** Tray.getBounds(); may be undefined or zero-sized. */
  getTrayBounds?: () => Rect | undefined | null;
  logger?: Logger;
}

export class QuickCheckinWindow {
  private readonly holder: SingleWindow;

  constructor(private readonly deps: QuickCheckinDeps) {
    this.holder = new SingleWindow(deps.createWindow, QUICK_CHECKIN_SPEC);
  }

  /**
   * Open (or refresh) the mini window. `focus: false` shows it without
   * stealing focus — used when a check-in becomes due on its own.
   */
  async open(context: QuickCheckinContext, opts: { focus?: boolean } = {}): Promise<void> {
    const tray = this.deps.getTrayBounds?.() ?? null;
    const workArea = this.workAreaFor(tray);
    const pos = positionNearTray(QUICK_CHECKIN_SPEC, workArea, tray);
    const w = this.holder.get(pos);
    w.setPosition(pos.x, pos.y);
    await w.ready();
    w.send(WINDOW_CHANNELS.quickCheckinContext, context);
    if (opts.focus) {
      w.show();
      w.focus();
    } else if (!w.isVisible()) {
      w.showInactive();
    }
  }

  hide(): void {
    this.holder.current?.hide();
  }

  destroy(): void {
    this.holder.destroy();
  }

  private workAreaFor(tray: Rect | null): Rect {
    if (tray && tray.width > 0) {
      return this.deps.screen.getDisplayNearestPoint({
        x: tray.x + tray.width / 2,
        y: tray.y + tray.height / 2,
      }).workArea;
    }
    return this.deps.screen.getPrimaryDisplay().workArea;
  }
}
