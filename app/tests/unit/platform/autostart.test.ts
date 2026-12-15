import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { isPackaged: false } }));
const { AGENT_LABEL, launchAgentPlist } = await import('../../../electron/platform/autostart');

describe('always-on launch agent', () => {
  const plist = launchAgentPlist('/Applications/Founder OS.app/Contents/MacOS/Founder OS');

  it('starts hidden at login and restarts only after a crash', () => {
    expect(plist).toContain(`<string>${AGENT_LABEL}</string>`);
    expect(plist).toContain('<string>/Applications/Founder OS.app/Contents/MacOS/Founder OS</string>');
    expect(plist).toContain('<string>--hidden</string>');
    expect(plist).toMatch(/<key>RunAtLoad<\/key>\s*<true\/>/);
    expect(plist).toMatch(/<key>SuccessfulExit<\/key>\s*<false\/>/);
  });

  it('escapes the executable path', () => {
    expect(launchAgentPlist('/A & B/<x>')).toContain('<string>/A &amp; B/&lt;x&gt;</string>');
  });

  it.runIf(process.platform === 'darwin')('is a valid property list', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fos-agent-'));
    try {
      const file = join(dir, 'agent.plist');
      writeFileSync(file, plist);
      expect(execFileSync('plutil', ['-lint', file]).toString()).toMatch(/OK/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
