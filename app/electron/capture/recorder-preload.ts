/**
 * Preload for the hidden recorder window (sandboxed). Exposes only a narrow
 * command/reply channel; no Node, no general IPC.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

const COMMAND = 'recorder:command';
const REPLY = 'recorder:reply';

contextBridge.exposeInMainWorld('aniRecorder', {
  onCommand(cb: (cmd: unknown) => void): void {
    ipcRenderer.on(COMMAND, (_e: IpcRendererEvent, cmd: unknown) => cb(cmd));
  },
  reply(msg: unknown): void {
    ipcRenderer.send(REPLY, msg);
  },
});
