import { silentLogger, type Logger } from '../types.js';
import type { ManagedWindow, WindowFactory, WindowSpec } from '../windows/types.js';
import {
  DEFAULT_RECORDER_OPTIONS,
  RECORDER_CHANNELS,
  type RecordedAudio,
  type RecorderBridge,
  type RecorderCommand,
  type RecorderReply,
  type RecorderStartOptions,
} from './protocol.js';

type CommandWithoutId = RecorderCommand extends infer C
  ? C extends { id: number }
    ? Omit<C, 'id'>
    : never
  : never;

/** Subset of Electron's ipcMain. */
export interface IpcMainLike {
  on(channel: string, listener: (event: { sender: { id: number } }, ...args: unknown[]) => void): unknown;
  removeListener(channel: string, listener: (...args: never[]) => void): unknown;
}

/** Hidden window hosting MediaRecorder (electron/recorder.html + recorder-preload). */
export const RECORDER_WINDOW_SPEC: WindowSpec = {
  role: 'recorder',
  page: 'recorder',
  route: '',
  title: 'Founder OS recorder',
  width: 200,
  height: 100,
  frame: false,
  resizable: false,
  movable: false,
  alwaysOnTop: false,
  visibleOnAllWorkspaces: false,
  skipTaskbar: true,
  fullscreenable: false,
  minimizable: false,
  maximizable: false,
  hidden: true,
  backgroundThrottling: false,
};

export interface HiddenWindowRecorderDeps {
  createWindow: WindowFactory;
  ipcMain: IpcMainLike;
  logger?: Logger;
  /** Reply timeout per command. Default 15 s (stop on long recordings converts the blob). */
  timeoutMs?: number;
}

/**
 * Main-process side of the recorder. One hidden window, created lazily on the
 * first start() and kept for later dumps (fast second start). Replies are
 * accepted only from that window's webContents.
 */
export function createHiddenWindowRecorder(
  deps: HiddenWindowRecorderDeps,
): RecorderBridge & { dispose(): void; webContentsId(): number | undefined } {
  const logger = deps.logger ?? silentLogger;
  const timeoutMs = deps.timeoutMs ?? 15_000;
  let win: ManagedWindow | null = null;
  let nextId = 1;
  const pending = new Map<
    number,
    { resolve: (r: RecorderReply) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  const interruptedListeners: Array<(e: string) => void> = [];

  const listener = (event: { sender: { id: number } }, ...args: unknown[]) => {
    if (
      !win ||
      win.isDestroyed() ||
      (win.webContentsId !== undefined && event.sender.id !== win.webContentsId)
    ) {
      logger.warn('recorder reply from unexpected sender ignored');
      return;
    }
    const reply = args[0] as RecorderReply;
    if (!reply || typeof reply !== 'object' || typeof reply.id !== 'number') return;
    if (reply.id === -1) {
      if (!reply.ok) for (const cb of interruptedListeners) cb(reply.error);
      return;
    }
    const p = pending.get(reply.id);
    if (!p) return;
    pending.delete(reply.id);
    clearTimeout(p.timer);
    p.resolve(reply);
  };
  deps.ipcMain.on(RECORDER_CHANNELS.reply, listener);

  async function ensureWindow(): Promise<ManagedWindow> {
    if (win && !win.isDestroyed()) return win;
    const w = deps.createWindow(RECORDER_WINDOW_SPEC);
    w.onClosed(() => {
      if (win === w) win = null;
      for (const [id, p] of pending) {
        clearTimeout(p.timer);
        p.reject(new Error('Recorder window closed.'));
        pending.delete(id);
      }
    });
    win = w;
    await w.ready();
    return w;
  }

  async function send(cmd: CommandWithoutId): Promise<RecorderReply> {
    const w = await ensureWindow();
    const id = nextId++;
    return new Promise<RecorderReply>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Recorder did not answer "${cmd.type}" in time.`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      w.send(RECORDER_CHANNELS.command, { ...cmd, id });
    });
  }

  function fail(reply: RecorderReply): never {
    const err = new Error(!reply.ok ? reply.error : 'Unexpected recorder reply.');
    if (!reply.ok && 'errorName' in reply && reply.errorName) err.name = reply.errorName;
    throw err;
  }

  return {
    async start(options) {
      const opts: RecorderStartOptions = { ...DEFAULT_RECORDER_OPTIONS, ...options };
      const r = await send({ type: 'start', options: opts });
      if (!r.ok || r.type !== 'started') fail(r);
    },
    async stop(): Promise<RecordedAudio> {
      const r = await send({ type: 'stop' });
      if (!r.ok || r.type !== 'stopped') fail(r);
      const data = r.data instanceof Uint8Array ? r.data : new Uint8Array(r.data);
      return { data, mime: r.mime, durationMs: r.durationMs };
    },
    async cancel() {
      if (!win || win.isDestroyed()) return;
      const r = await send({ type: 'cancel' });
      if (!r.ok) fail(r);
    },
    onInterrupted(cb) {
      interruptedListeners.push(cb);
    },
    /** For installMediaPermissionHandlers: the recorder window's webContents id (undefined until first start). */
    webContentsId() {
      return win && !win.isDestroyed() ? win.webContentsId : undefined;
    },
    dispose() {
      deps.ipcMain.removeListener(RECORDER_CHANNELS.reply, listener as (...args: never[]) => void);
      for (const p of pending.values()) clearTimeout(p.timer);
      pending.clear();
      if (win && !win.isDestroyed()) win.close();
      win = null;
    },
  };
}
