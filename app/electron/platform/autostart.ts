import { app } from 'electron';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Always on: "Launch at login" is a per-user launchd agent instead of a login item. launchd starts Founder OS
 * quietly (menu bar only) when the user logs in and starts it again if it crashes; quitting from the menu
 * (exit code 0) is respected. Packaged app only. The old login item is removed so the app does not start twice.
 */
export const AGENT_LABEL = 'com.founderos.app';
export const agentPath = () => join(homedir(), 'Library', 'LaunchAgents', `${AGENT_LABEL}.plist`);

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function launchAgentPlist(executable: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${AGENT_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${esc(executable)}</string>
    <string>--hidden</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>30</integer>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>LimitLoadToSessionType</key>
  <string>Aqua</string>
</dict>
</plist>
`;
}

export function applyAutostart(enabled: boolean): void {
  if (!app.isPackaged || process.platform !== 'darwin') return;
  try {
    if (app.getLoginItemSettings().openAtLogin) app.setLoginItemSettings({ openAtLogin: false });
    const path = agentPath();
    if (!enabled) {
      if (existsSync(path)) rmSync(path);
      return;
    }
    const want = launchAgentPlist(process.execPath);
    if (existsSync(path) && readFileSync(path, 'utf8') === want) return;
    mkdirSync(join(homedir(), 'Library', 'LaunchAgents'), { recursive: true });
    writeFileSync(path, want, { mode: 0o644 });
  } catch (err) {
    console.error('[autostart] could not update the launch agent', err);
  }
}
