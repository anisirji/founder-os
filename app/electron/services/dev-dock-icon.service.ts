import { join } from 'node:path';
import { app, nativeImage } from 'electron';
import { defineService } from '@core/services';

/**
 * In development (`pnpm dev`) the Dock shows Electron's icon; show the app icon instead. Packaged builds get
 * it from Contents/Resources/icon.icns (electron-builder mac.icon), so this does nothing there.
 */
export default defineService({
  id: 'dev-dock-icon',
  order: 0,
  start() {
    if (app.isPackaged || process.platform !== 'darwin') return;
    const img = nativeImage.createFromPath(join(__dirname, '../../build/icon.png'));
    if (!img.isEmpty()) app.dock?.setIcon(img);
  },
});
