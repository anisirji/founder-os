/**
 * Electron bindings for the capture module. The ONLY place (with the recorder
 * preload/renderer) that imports 'electron'. Main process only.
 *
 * Moves to app/electron/capture.ts; everything else moves to app/src/core/capture/.
 */
import {
  BrowserWindow,
  Notification,
  clipboard,
  globalShortcut,
  ipcMain,
  screen,
  session,
  shell,
  systemPreferences,
  type BrowserWindowConstructorOptions,
} from 'electron';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import type { ClipboardLike } from '@core/capture/clipboard/screenshot.js';
import type { GlobalShortcutLike } from '@core/capture/hotkeys/manager.js';
import type { NotificationFactory } from '@core/capture/notifications/notifier.js';
import type { IpcMainLike } from '@core/capture/voice/bridge.js';
import type { MediaAccessLike } from '@core/capture/voice/permissions.js';
import type { RecordedAudio } from '@core/capture/voice/protocol.js';
import type { ManagedWindow, ScreenLike, WindowFactory, WindowSpec } from '@core/capture/windows/types.js';

export const electronGlobalShortcut: GlobalShortcutLike = globalShortcut;
/**
 * Electron 45 clipboard (async, ClipboardItem-based). Image preference:
 * PNG, then any other image/* type the platform exposes.
 * VERIFY MANUALLY on macOS: which types a ⌃⇧⌘4 screenshot and a Finder file
 * copy expose (expected: image/png; text/uri-list for files).
 */
export const electronClipboard: ClipboardLike = {
  async readImage() {
    const items = await clipboard.read();
    for (const item of items) {
      const type = item.types.includes('image/png')
        ? 'image/png'
        : item.types.find((t) => t.startsWith('image/'));
      if (!type) continue;
      const blob = (await item.getType(type)) as Blob;
      return { data: new Uint8Array(await blob.arrayBuffer()), mime: type };
    }
    return null;
  },
  async readFileUrl() {
    const items = await clipboard.read();
    for (const item of items) {
      if (!item.types.includes('text/uri-list')) continue;
      const blob = (await item.getType('text/uri-list')) as Blob;
      const first = (await blob.text())
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l && !l.startsWith('#'));
      if (first?.startsWith('file://')) return first;
    }
    const raw = 'electron application/osclipboard;format="public.file-url"';
    if (await clipboard.has(raw)) {
      for (const item of await clipboard.read()) {
        if (!item.types.includes(raw)) continue;
        const v = (await ((await item.getType(raw)) as Blob).text()).trim();
        if (v.startsWith('file://')) return v;
      }
    }
    return null;
  },
};
export const electronScreen: ScreenLike = screen;
export const electronIpcMain: IpcMainLike = ipcMain as unknown as IpcMainLike;

export const electronMediaAccess: MediaAccessLike = {
  getMediaAccessStatus: (t) =>
    process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus(t) : 'unknown',
  askForMediaAccess: (t) =>
    process.platform === 'darwin' ? systemPreferences.askForMediaAccess(t) : Promise.resolve(true),
};

/** Plain notification: no actions / reply (unsupported for unsigned builds). */
export const electronNotificationFactory: NotificationFactory = ({ title, body, silent }) =>
  new Notification({ title, body, ...(silent !== undefined ? { silent } : {}) });

export const openExternal = (url: string): void => {
  void shell.openExternal(url);
};

export interface ElectronWindowFactoryOptions {
  /** The app's main preload (exposes window.ani). */
  appPreload: string;
  /** Built electron/recorder-preload.ts. */
  recorderPreload: string;
  /** Load the app renderer at a hash route (dev server URL or file://…/index.html#route). */
  loadAppRoute: (win: BrowserWindow, route: string) => Promise<void>;
  /** Load electron/recorder.html (dev URL or file). */
  loadRecorderPage: (win: BrowserWindow) => Promise<void>;
}

export function createElectronWindowFactory(opts: ElectronWindowFactoryOptions): WindowFactory {
  return (spec: WindowSpec): ManagedWindow => {
    const isRecorder = spec.page === 'recorder';
    const options: BrowserWindowConstructorOptions = {
      title: spec.title,
      width: spec.width,
      height: spec.height,
      ...(spec.x !== undefined && spec.y !== undefined ? { x: spec.x, y: spec.y } : {}),
      show: false,
      frame: spec.frame,
      resizable: spec.resizable,
      movable: spec.movable,
      minimizable: spec.minimizable,
      maximizable: spec.maximizable,
      fullscreenable: spec.fullscreenable,
      skipTaskbar: spec.skipTaskbar,
      alwaysOnTop: spec.alwaysOnTop,
      transparent: spec.transparent ?? false,
      hasShadow: !spec.transparent,
      ...(spec.vibrancy ? { vibrancy: spec.vibrancy, visualEffectState: 'active' as const } : {}),
      ...(spec.role === 'quick-capture' || spec.role === 'quick-checkin' ? { type: 'panel' } : {}),
      webPreferences: {
        preload: isRecorder ? opts.recorderPreload : opts.appPreload,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        backgroundThrottling: spec.backgroundThrottling,
        spellcheck: !isRecorder,
      },
    };
    const win = new BrowserWindow(options);
    if (spec.alwaysOnTop && spec.alwaysOnTopLevel) win.setAlwaysOnTop(true, spec.alwaysOnTopLevel);
    if (spec.visibleOnAllWorkspaces) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    // Utility windows never navigate or open new windows.
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

    const loaded = isRecorder ? opts.loadRecorderPage(win) : opts.loadAppRoute(win, spec.route);
    loaded.catch(() => {});
    return wrap(win, loaded);
  };
}

function wrap(win: BrowserWindow, loaded: Promise<void>): ManagedWindow {
  const webContentsId = win.webContents.id;
  return {
    webContentsId,
    show: () => win.show(),
    showInactive: () => win.showInactive(),
    focus: () => win.focus(),
    hide: () => win.hide(),
    close: () => {
      if (!win.isDestroyed()) win.close();
    },
    isDestroyed: () => win.isDestroyed(),
    isVisible: () => !win.isDestroyed() && win.isVisible(),
    setPosition: (x, y) => win.setPosition(Math.round(x), Math.round(y)),
    send: (channel, ...args) => {
      if (!win.isDestroyed()) win.webContents.send(channel, ...args);
    },
    onBlur: (cb) => {
      win.on('blur', cb);
    },
    onClosed: (cb) => {
      win.on('closed', cb);
    },
    ready: () => loaded,
  };
}

/**
 * Allow microphone ('media' with audio only) for the recorder window and deny
 * every other permission request from any renderer. Call once after app ready.
 * `isRecorder(webContentsId)` should return true only for the recorder window.
 */
export function installMediaPermissionHandlers(isRecorder: (webContentsId: number) => boolean): void {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    if (permission === 'media' && isRecorder(wc.id)) {
      const types = (details as { mediaTypes?: string[] }).mediaTypes ?? [];
      callback(types.length > 0 && types.every((t) => t === 'audio'));
      return;
    }
    callback(false);
  });
  ses.setPermissionCheckHandler(
    (wc, permission) => permission === 'media' && wc !== null && isRecorder(wc.id),
  );
}

/** VoiceDumpController.rescue implementation: <userData>/recovered/<stamp>.webm */
export function createAudioRescue(userData: string): (audio: RecordedAudio) => Promise<string> {
  return async (audio) => {
    const dir = path.join(userData, 'recovered');
    await fsp.mkdir(dir, { recursive: true });
    const file = path.join(dir, `voice-${new Date().toISOString().replace(/[:.]/g, '-')}.webm`);
    await fsp.writeFile(file, audio.data, { flag: 'wx' });
    return file;
  };
}
