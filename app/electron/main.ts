import { app, dialog, nativeTheme, powerSaveBlocker } from 'electron';
import { getPreference } from '@core/preferences/read';
import { setPlatform } from '@core/platform';
import { runRenameFollowUp } from '@core/platform/renameNotice';
import type { FileSecretsStore } from '@core/platform/secretsFile';
import { createRuntime, type Runtime } from '@core/runtime';
import { registerIpc } from './ipc';
import { configureDataDir, dataPaths } from './paths';
import { createElectronPlatform } from './platform/electron-platform';
import { applyAutostart } from './platform/autostart';
import { createTray, type TrayController } from './platform/tray';
import { runSmokeTest } from './smoke';
import { discoverAllServices } from './services';
import { startServices, type StopFn } from '@core/services';
import { getPlatform } from '@core/platform';
import { createMainWindow, markQuitting, openQuickCheckin, showMainWindow } from './windows';
import { appNow } from '@core/scheduler/clock';
import { attachTestHooks, installTestClock } from './test-hooks';

const SMOKE = process.argv.includes('--smoke-test');
const dataDir = configureDataDir({ migrate: !SMOKE });
const userData = dataDir.dir;

let runtime: Runtime | null = null;
let tray: TrayController | null = null;
let stopServices: StopFn | null = null;
/** powerSaveBlocker id while "keep the Mac awake" is on */
let awakeBlocker: number | null = null;

function applyPreferences(rt: Runtime) {
  nativeTheme.themeSource = getPreference(rt.db, 'ui.theme');
  applyAutostart(getPreference(rt.db, 'system.launch_at_login'));
  // Always on: no idle system sleep (the display may still sleep), so the tunnel and MCP stay reachable.
  const awake = getPreference(rt.db, 'system.keep_awake');
  if (awake && awakeBlocker === null) awakeBlocker = powerSaveBlocker.start('prevent-app-suspension');
  if (!awake && awakeBlocker !== null) {
    powerSaveBlocker.stop(awakeBlocker);
    awakeBlocker = null;
  }
}

async function boot() {
  await app.whenReady();
  installTestClock(); // no-op unless ANI_TEST_HOOKS=1 on an unpackaged build
  runtime = createRuntime({
    dbPath: dataPaths(userData).db,
    clock: appNow,
    seedDir: dataPaths(userData).seed,
    // E2E runs keep the fixed default zone so results do not depend on the machine.
    detectTimezone: process.env.ANI_TEST_HOOKS !== '1',
  });
  const rt = runtime;
  tray = createTray({
    showMain: (path) => showMainWindow(path),
    openQuickCheckin: () => void openQuickCheckin(),
    runCommand: async (name) => {
      if (!rt.bus.has(name)) return false;
      const res = await rt.bus.runRaw(name, {}, { actor: 'user' });
      if (!res.ok) getPlatform().notify({ title: 'Founder OS', body: res.error.message });
      return true;
    },
    notify: (title, body) => getPlatform().notify({ title, body }),
    quit: () => app.quit(),
  });
  setPlatform(createElectronPlatform(userData, () => tray));
  try {
    // After the one-time move from the pre-rename data folder: check secrets, show the notice once.
    runRenameFollowUp({
      userData,
      secrets: getPlatform().secrets as FileSecretsStore,
      notify: (n) => getPlatform().notify(n),
    });
  } catch (err) {
    console.error('[main] rename follow-up failed', err);
  }
  attachTestHooks(rt, dataPaths(userData).db);
  registerIpc(rt);
  applyPreferences(rt);
  rt.events.on('db:changed', (e) => {
    if (e.entities.includes('preferences')) applyPreferences(rt);
  });
  rt.jobs.start();
  stopServices = await startServices(discoverAllServices(), { rt, platform: getPlatform() });
  // Launched at login → start quietly in the menu bar.
  const atLogin = app.isPackaged && app.getLoginItemSettings().wasOpenedAtLogin;
  createMainWindow({ show: !atLogin && !process.argv.includes('--hidden') });
}

if (SMOKE) {
  void app.whenReady().then(runSmokeTest);
} else if (dataDir.status === 'blocked') {
  // The previous app (pre-rename) is still running from the old data folder; moving it now could corrupt it.
  void app.whenReady().then(() => {
    dialog.showMessageBoxSync({
      type: 'info',
      message: 'Quit the old app first',
      detail:
        'Founder OS moves your data over from the previous version on first launch, but that version is still running. Quit it from its menu-bar icon, then open Founder OS again.',
    });
    app.quit();
  });
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showMainWindow());
  app.on('activate', () => showMainWindow());
  // Tray app: closing every window must not quit.
  app.on('window-all-closed', () => {});
  app.on('before-quit', () => {
    markQuitting();
    tray?.destroy();
    void stopServices?.();
    void runtime?.close();
    runtime = null;
  });
  boot().catch((err) => {
    console.error('[main] boot failed', err);
    app.exit(1);
  });
}
