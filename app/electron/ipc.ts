import { ipcMain } from 'electron';
import { IPC_EVENT, IPC_RUN } from '@shared/bridge';
import type { Runtime } from '@core/runtime';
import { allWindows, isTrustedUrl } from './windows';

/** Routes window.ani.run → command bus (actor 'user') and forwards every main event to all windows. */
export function registerIpc(rt: Runtime): void {
  ipcMain.handle(IPC_RUN, async (event, name: unknown, input: unknown) => {
    const url = event.senderFrame?.url ?? '';
    if (!isTrustedUrl(url)) {
      return { ok: false, error: { code: 'forbidden', message: 'Untrusted sender' } };
    }
    if (typeof name !== 'string') {
      return { ok: false, error: { code: 'validation_error', message: 'Command name must be a string' } };
    }
    return rt.bus.runRaw(name, input, { actor: 'user' });
  });

  rt.events.onAny((name, payload) => {
    for (const win of allWindows()) win.webContents.send(IPC_EVENT, name, payload);
  });
}
