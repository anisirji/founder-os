import { contextBridge, ipcRenderer } from 'electron';
import { IPC_EVENT, IPC_RUN, type AniBridge } from '@shared/bridge';

type Listener = (payload: unknown) => void;
const listeners = new Map<string, Set<Listener>>();

ipcRenderer.on(IPC_EVENT, (_e, name: string, payload: unknown) => {
  listeners.get(name)?.forEach((cb) => {
    try {
      cb(payload);
    } catch (err) {
      console.error(`[ani] listener for ${name} failed`, err);
    }
  });
});

const api: AniBridge = {
  run: (name, input) => ipcRenderer.invoke(IPC_RUN, String(name), input ?? {}),
  on(event, cb) {
    const set = listeners.get(event) ?? new Set<Listener>();
    set.add(cb as Listener);
    listeners.set(event, set);
    return () => {
      set.delete(cb as Listener);
    };
  },
};

contextBridge.exposeInMainWorld('ani', api);
