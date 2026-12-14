export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type WindowRole = 'quick-capture' | 'quick-checkin' | 'recorder';

/**
 * Platform-neutral description of a utility window. The Electron adapter
 * (electron/adapters.ts → createElectronWindowFactory) maps this onto
 * BrowserWindow options with the app's preload and secure webPreferences.
 */
export interface WindowSpec {
  role: WindowRole;
  /**
   * Which renderer entry + preload to use. 'app' = the main React bundle with
   * the standard preload (window.ani); 'recorder' = electron/recorder.html with
   * electron/recorder-preload (window.aniRecorder). Default 'app'.
   */
  page?: 'app' | 'recorder';
  /** Renderer route (hash) to load, e.g. "/quick-capture". */
  route: string;
  width: number;
  height: number;
  x?: number;
  y?: number;
  frame: boolean;
  resizable: boolean;
  movable: boolean;
  alwaysOnTop: boolean;
  /** macOS window level when alwaysOnTop. */
  alwaysOnTopLevel?: 'floating' | 'pop-up-menu' | 'modal-panel' | 'status';
  visibleOnAllWorkspaces: boolean;
  skipTaskbar: boolean;
  fullscreenable: boolean;
  minimizable: boolean;
  maximizable: boolean;
  /** Never visible (recorder). */
  hidden?: boolean;
  /** Keep timers/MediaRecorder running while hidden. */
  backgroundThrottling: boolean;
  transparent?: boolean;
  vibrancy?: 'popover' | 'hud' | 'menu';
  title: string;
}

/** Minimal window surface the controllers use (BrowserWindow satisfies it via the adapter). */
export interface ManagedWindow {
  /** webContents.id – used to verify IPC senders. */
  readonly webContentsId?: number;
  show(): void;
  /** Show without stealing focus from the user's current app. */
  showInactive(): void;
  focus(): void;
  hide(): void;
  close(): void;
  isDestroyed(): boolean;
  isVisible(): boolean;
  setPosition(x: number, y: number): void;
  /** webContents.send */
  send(channel: string, ...args: unknown[]): void;
  onBlur(cb: () => void): void;
  onClosed(cb: () => void): void;
  /** Resolves when the renderer has finished loading. */
  ready(): Promise<void>;
}

export type WindowFactory = (spec: WindowSpec) => ManagedWindow;

/** Injected screen info (Electron `screen`). */
export interface ScreenLike {
  getCursorScreenPoint(): { x: number; y: number };
  getDisplayNearestPoint(p: { x: number; y: number }): { workArea: Rect };
  getPrimaryDisplay(): { workArea: Rect };
}
