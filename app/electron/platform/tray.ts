import { join } from 'node:path';
import { Menu, Tray, app, nativeImage } from 'electron';
import { TRAY_COMMANDS, type TrayStatus } from '@shared/tray';
import { resourcePath } from '../paths';

export const TRAY_PLACEHOLDER = '◦ Founder OS';

export interface TrayController {
  setTitle(text: string): void;
  setStatus(status: TrayStatus): void;
  destroy(): void;
}

export interface TrayActions {
  showMain(path?: string): void;
  openQuickCheckin(): void;
  /** run a command by name (actor 'user'); returns false if it does not exist yet */
  runCommand(name: string): Promise<boolean>;
  notify(title: string, body: string): void;
  quit(): void;
}

/** Menu-bar icon + title + dropdown (DECISIONS §12, §18). */
export function createTray(actions: TrayActions): TrayController {
  // Template image (black on transparent; macOS tints it). Electron picks trayTemplate@2x.png on Retina.
  const trayDir = app.isPackaged ? join(process.resourcesPath, 'tray') : resourcePath('tray');
  const icon = nativeImage.createFromPath(join(trayDir, 'trayTemplate.png'));
  icon.setTemplateImage(true);
  const tray = new Tray(icon);
  tray.setToolTip('Founder OS');
  tray.setTitle(TRAY_PLACEHOLDER, { fontType: 'monospacedDigit' });
  let status: TrayStatus = { currentTask: null, running: false };

  const cmd = (name: string, label: string) => async () => {
    const ok = await actions.runCommand(name);
    if (!ok) actions.notify('Founder OS', `${label} is not available yet.`);
  };

  const rebuild = () => {
    const hasTask = Boolean(status.currentTask);
    const taskLine = hasTask
      ? `${status.running ? '▶' : '⏸'} ${status.currentTask}${status.elapsed ? `  ${status.elapsed}` : ''}`
      : 'No task running';
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: taskLine, enabled: false },
        hasTask && !status.running
          ? { label: 'Resume', click: cmd(TRAY_COMMANDS.resume, 'Resume') }
          : { label: 'Pause', enabled: hasTask, click: cmd(TRAY_COMMANDS.pause, 'Pause') },
        { label: 'Finish', enabled: hasTask, click: cmd(TRAY_COMMANDS.finish, 'Finish') },
        { label: 'Skip', enabled: hasTask, click: cmd(TRAY_COMMANDS.skip, 'Skip') },
        { type: 'separator' },
        { label: 'Quick voice dump', click: cmd(TRAY_COMMANDS.voiceDump, 'Voice dump') },
        { label: 'Capture thought…', click: cmd(TRAY_COMMANDS.captureThought, 'Capture') },
        { label: 'Quick Check-in…', click: actions.openQuickCheckin },
        { type: 'separator' },
        { label: "Open today's plan", click: () => actions.showMain('/') },
        { label: 'Open Founder OS', click: () => actions.showMain() },
        { type: 'separator' },
        { label: `Quit ${app.getName()}`, accelerator: 'Command+Q', click: actions.quit },
      ]),
    );
  };
  rebuild();

  return {
    setTitle(text) {
      if (!tray.isDestroyed()) tray.setTitle(text || TRAY_PLACEHOLDER, { fontType: 'monospacedDigit' });
    },
    setStatus(next) {
      status = next;
      if (!tray.isDestroyed()) rebuild();
    },
    destroy: () => tray.destroy(),
  };
}
