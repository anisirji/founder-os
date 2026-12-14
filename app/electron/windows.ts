import { join } from 'node:path';
import { BrowserWindow, app, screen, shell } from 'electron';

const RENDERER_URL = process.env.ELECTRON_RENDERER_URL;

const webPreferences = (): Electron.WebPreferences => ({
  preload: join(__dirname, '../preload/index.cjs'),
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  webSecurity: true,
  spellcheck: true,
});

/** Loads the renderer at a hash route, e.g. "/today" or "/mini/checkin?x=1". */
function loadRoute(win: BrowserWindow, route: string): Promise<void> {
  const hash = route.startsWith('/') ? route : `/${route}`;
  if (RENDERER_URL) return win.loadURL(`${RENDERER_URL}#${hash}`);
  return win.loadFile(join(__dirname, '../renderer/index.html'), { hash });
}

export function isTrustedUrl(url: string): boolean {
  if (RENDERER_URL && url.startsWith(RENDERER_URL)) return true;
  return url.startsWith('file://');
}

function harden(win: BrowserWindow) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!isTrustedUrl(url)) e.preventDefault();
  });
}

let mainWindow: BrowserWindow | null = null;
let quitting = false;

export const markQuitting = () => {
  quitting = true;
};

export function getMainWindow(): BrowserWindow | null {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

export function createMainWindow(opts: { show?: boolean } = {}): BrowserWindow {
  const win = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Founder OS',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 16 },
    backgroundColor: '#0E0D0C',
    webPreferences: webPreferences(),
  });
  harden(win);
  if (opts.show ?? true) win.once('ready-to-show', () => win.show());
  // Closing the window only hides it: the app keeps living in the menu bar (DECISIONS §12).
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    win.hide();
    if (process.platform === 'darwin') app.dock?.hide();
  });
  win.on('show', () => {
    if (process.platform === 'darwin') void app.dock?.show();
  });
  void loadRoute(win, '/');
  mainWindow = win;
  return win;
}

export function showMainWindow(path?: string): void {
  const win = getMainWindow() ?? createMainWindow();
  if (path) win.webContents.send('ani:event', 'ui:navigate', { path });
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

export interface AuxWindowOptions {
  /** hash route in the renderer, e.g. "/mini/checkin?x=1" or "/hidden/recorder" */
  route: string;
  width: number;
  height: number;
  /** default: shown when ready. false = hidden helper window (e.g. audio recorder). */
  show?: boolean;
  alwaysOnTop?: boolean;
  frame?: boolean;
  resizable?: boolean;
  title?: string;
  /** default: top-right of the primary display */
  position?: { x: number; y: number };
  /**
   * Separate renderer entry instead of the main index.html (any src/ui/<name>.html is built automatically).
   * Prefer a hash route in the main renderer; use this only when a lean bundle really matters.
   */
  html?: string;
}

const aux = new Map<string, BrowserWindow>();

/**
 * Opens (or re-routes and focuses) a keyed auxiliary window. All windows share the one preload,
 * so they only ever see window.ani. Domains call this instead of editing this file.
 */
export function openAuxWindow(key: string, o: AuxWindowOptions): BrowserWindow {
  const existing = aux.get(key);
  const load = (win: BrowserWindow) => {
    if (o.html) {
      const hash = o.route.startsWith('/') ? o.route : `/${o.route}`;
      if (RENDERER_URL) return win.loadURL(`${RENDERER_URL}/${o.html}#${hash}`);
      return win.loadFile(join(__dirname, '../renderer', o.html), { hash });
    }
    return loadRoute(win, o.route);
  };
  if (existing && !existing.isDestroyed()) {
    void load(existing);
    if (o.show ?? true) {
      existing.showInactive();
      existing.focus();
    }
    return existing;
  }
  const { workArea } = screen.getPrimaryDisplay();
  const win = new BrowserWindow({
    width: o.width,
    height: o.height,
    x: o.position?.x ?? workArea.x + workArea.width - o.width - 16,
    y: o.position?.y ?? workArea.y + 16,
    resizable: o.resizable ?? false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: o.alwaysOnTop ?? false,
    skipTaskbar: true,
    show: false,
    frame: o.frame ?? false,
    backgroundColor: '#161412',
    title: o.title ?? 'Founder OS',
    webPreferences: webPreferences(),
  });
  if (o.alwaysOnTop) {
    win.setAlwaysOnTop(true, 'floating');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }
  harden(win);
  if (o.show ?? true) win.once('ready-to-show', () => win.show());
  win.on('closed', () => aux.delete(key));
  void load(win);
  aux.set(key, win);
  return win;
}

export function closeAuxWindow(key: string): void {
  const win = aux.get(key);
  if (win && !win.isDestroyed()) win.close();
}

export function getAuxWindow(key: string): BrowserWindow | null {
  const win = aux.get(key);
  return win && !win.isDestroyed() ? win : null;
}

/** 360×220 always-on-top Quick Check-in window (DECISIONS §1: opened for every check-in). */
export function openQuickCheckin(params: Record<string, string> = {}): BrowserWindow {
  const qs = new URLSearchParams(params).toString();
  return openAuxWindow('quick-checkin', {
    route: `/mini/checkin${qs ? `?${qs}` : ''}`,
    width: 360,
    height: 220,
    alwaysOnTop: true,
    title: 'Quick Check-in',
  });
}

export function closeQuickCheckin(): void {
  closeAuxWindow('quick-checkin');
}

export function allWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed());
}
