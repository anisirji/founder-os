import { mkdirSync } from 'node:fs';
import { Notification, app } from 'electron';
import type { Platform } from '@core/platform';
import { dataPaths } from '../paths';
import { closeQuickCheckin, openQuickCheckin, showMainWindow } from '../windows';
import { createSecretsStore } from './secrets';
import type { TrayController } from './tray';

const live = new Set<Notification>();

export function createElectronPlatform(userData: string, tray: () => TrayController | null): Platform {
  const paths = dataPaths(userData);
  mkdirSync(paths.attachments, { recursive: true });
  mkdirSync(paths.backups, { recursive: true });
  return {
    setTrayTitle: (text) => tray()?.setTitle(text),
    setTrayStatus: (status) => tray()?.setStatus(status),
    notify({ title, body, silent, onClick }) {
      if (!Notification.isSupported()) return;
      const n = new Notification({ title, body: body ?? '', silent: silent ?? false });
      live.add(n);
      const release = () => live.delete(n);
      n.on('click', () => {
        release();
        onClick?.();
      });
      n.on('close', release);
      n.show();
    },
    openQuickCheckin: (params) => void openQuickCheckin(params),
    closeQuickCheckin,
    showMainWindow,
    setLaunchAtLogin(enabled) {
      // Registering the dev Electron binary as a login item would be wrong; packaged only.
      if (!app.isPackaged) return;
      app.setLoginItemSettings({ openAtLogin: enabled });
    },
    secrets: createSecretsStore(paths.secrets),
    paths: { userData: paths.userData, attachments: paths.attachments, backups: paths.backups },
  };
}
