import type { TrayStatus } from '@shared/tray';

/**
 * Platform services (Electron-only things) behind an interface, so src/core never imports 'electron'
 * and runs in plain Node for tests. electron/main.ts installs the real implementation at startup;
 * tests get the in-memory fake below (inspect `memoryPlatform().calls`).
 */

export interface SecretsStore {
  /** Encrypted at rest with Electron safeStorage (Keychain). Values are never logged. */
  get(name: string): string | null;
  set(name: string, value: string): void;
  has(name: string): boolean;
  delete(name: string): void;
  isAvailable(): boolean;
  /** Stored but cannot be decrypted (e.g. written under the pre-rename Keychain item): ask for it again. */
  needsReentry?(name: string): boolean;
}

export interface NotifyOptions {
  title: string;
  body?: string;
  silent?: boolean;
  /** Called when the user clicks the notification. */
  onClick?: () => void;
}

export interface Platform {
  /** Menu-bar text, e.g. "▶ Interview prep 0:35". Empty string → default placeholder. */
  setTrayTitle(text: string): void;
  /** Updates the dropdown (current task, enables Pause/Finish/Skip). See @shared/tray. */
  setTrayStatus(status: TrayStatus): void;
  /** Plain notification (no actions — unsigned builds; see DECISIONS §1). */
  notify(opts: NotifyOptions): void;
  /** Opens (or focuses) the 360×220 always-on-top Quick Check-in window. */
  openQuickCheckin(params?: Record<string, string>): void;
  closeQuickCheckin(): void;
  /** Shows the main window, optionally navigating to a hash route like "/inbox". */
  showMainWindow(path?: string): void;
  setLaunchAtLogin(enabled: boolean): void;
  secrets: SecretsStore;
  paths: { userData: string; attachments: string; backups: string };
}

export interface PlatformCall {
  fn: string;
  args: unknown[];
}

export function memoryPlatform(): Platform & { calls: PlatformCall[]; trayTitle: string } {
  const secrets = new Map<string, string>();
  const calls: PlatformCall[] = [];
  const rec =
    (fn: string) =>
    (...args: unknown[]) => {
      calls.push({ fn, args });
    };
  const p = {
    calls,
    trayTitle: '',
    setTrayTitle(text: string) {
      p.trayTitle = text;
      calls.push({ fn: 'setTrayTitle', args: [text] });
    },
    setTrayStatus: rec('setTrayStatus'),
    notify: rec('notify'),
    openQuickCheckin: rec('openQuickCheckin'),
    closeQuickCheckin: rec('closeQuickCheckin'),
    showMainWindow: rec('showMainWindow'),
    setLaunchAtLogin: rec('setLaunchAtLogin'),
    secrets: {
      get: (n: string) => secrets.get(n) ?? null,
      set: (n: string, v: string) => void secrets.set(n, v),
      has: (n: string) => secrets.has(n),
      delete: (n: string) => void secrets.delete(n),
      isAvailable: () => true,
    },
    paths: {
      userData: '/tmp/founderos-test',
      attachments: '/tmp/founderos-test/attachments',
      backups: '/tmp/founderos-test/backups',
    },
  };
  return p;
}

let current: Platform = memoryPlatform();

export function getPlatform(): Platform {
  return current;
}

export function setPlatform(p: Platform): void {
  current = p;
}

/** Convenience: update the menu-bar title from anywhere in main. */
export function setTrayTitle(text: string): void {
  current.setTrayTitle(text);
}
