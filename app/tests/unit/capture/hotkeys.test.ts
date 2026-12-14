import { describe, expect, it, vi } from 'vitest';
import {
  checkAccelerator,
  formatAcceleratorMac,
  normalizeAccelerator,
  parseAccelerator,
} from '@core/capture/hotkeys/accelerator.js';
import {
  DEFAULT_HOTKEYS,
  HotkeyManager,
  resolveHotkeyPreference,
  validateBindings,
  type GlobalShortcutLike,
} from '@core/capture/hotkeys/manager.js';
import { fixedClock } from './fixtures.js';

class MockGlobalShortcut implements GlobalShortcutLike {
  /** Accelerators owned by other apps. */
  taken = new Set<string>();
  registered = new Map<string, () => void>();
  register = vi.fn((acc: string, cb: () => void) => {
    if (this.taken.has(acc) || this.registered.has(acc)) return false;
    if (acc.includes('Bogus')) throw new Error('Invalid accelerator');
    this.registered.set(acc, cb);
    return true;
  });
  unregister = vi.fn((acc: string) => {
    this.registered.delete(acc);
  });
  isRegistered = (acc: string) => this.registered.has(acc);
  press(acc: string) {
    this.registered.get(acc)?.();
  }
}

function setup() {
  const gs = new MockGlobalShortcut();
  const handlers = { quickText: vi.fn(), voice: vi.fn(), screenshot: vi.fn() };
  const clock = fixedClock();
  const onReport = vi.fn();
  const mgr = new HotkeyManager({ globalShortcut: gs, handlers, clock, onReport });
  return { gs, handlers, clock, mgr, onReport };
}

describe('accelerator parsing', () => {
  it('normalises aliases and modifier order', () => {
    expect(normalizeAccelerator('Shift+Option+space')).toBe('Alt+Shift+Space');
    expect(normalizeAccelerator('cmd+alt+r')).toBe('Alt+Command+R');
    expect(normalizeAccelerator('CmdOrCtrl+Shift+F5')).toBe('Shift+Command+F5');
    expect(normalizeAccelerator('F13')).toBe('F13');
    expect(formatAcceleratorMac('Alt+Shift+Space')).toBe('⌥⇧Space');
    expect(formatAcceleratorMac('Alt+Command+V')).toBe('⌥⌘V');
  });

  it('rejects malformed shortcuts', () => {
    for (const bad of [
      '',
      'R',
      'Shift+R',
      'Command+',
      'Command+R+T',
      'R+Command',
      'Command+Banana',
      'Command++',
    ]) {
      expect(parseAccelerator(bad).ok, bad).toBe(false);
    }
  });

  it('flags macOS-reserved and standard app shortcuts', () => {
    expect(checkAccelerator('Alt+Command+Space').issues[0]).toMatchObject({
      code: 'reserved',
      severity: 'warning',
    });
    expect(checkAccelerator('Command+Space').issues[0]?.message).toContain('Spotlight');
    expect(checkAccelerator('Command+C').issues[0]).toMatchObject({
      code: 'app_standard',
      severity: 'error',
    });
    expect(checkAccelerator('Command+Tab').issues.some((i) => i.severity === 'error')).toBe(true);
    expect(checkAccelerator('Alt+R').issues[0]).toMatchObject({ code: 'option_letter', severity: 'warning' });
    for (const acc of Object.values(DEFAULT_HOTKEYS)) expect(checkAccelerator(acc!).issues).toEqual([]);
  });

  it('detects duplicates across actions', () => {
    const v = validateBindings({ quickText: 'Alt+Command+R', voice: 'Command+Alt+R', screenshot: null });
    expect(v.quickText.issues).toEqual([]);
    expect(v.voice.issues[0]).toMatchObject({ code: 'duplicate', severity: 'error' });
    expect(v.screenshot).toEqual({ canonical: null, issues: [] });
  });

  it('resolves stored preferences over defaults', () => {
    expect(resolveHotkeyPreference(undefined)).toEqual(DEFAULT_HOTKEYS);
    expect(resolveHotkeyPreference({ voice: '', screenshot: 'Control+Alt+S', junk: 1 })).toEqual({
      quickText: DEFAULT_HOTKEYS.quickText,
      voice: null,
      screenshot: 'Control+Alt+S',
    });
  });
});

describe('HotkeyManager', () => {
  it('registers the defaults and fires handlers', () => {
    const { gs, handlers, mgr, onReport } = setup();
    const report = mgr.apply(DEFAULT_HOTKEYS);
    expect(report.ok).toBe(true);
    expect([...gs.registered.keys()].sort()).toEqual(['Alt+Command+R', 'Alt+Command+V', 'Alt+Shift+Space']);
    gs.press('Alt+Shift+Space');
    expect(handlers.quickText).toHaveBeenCalledTimes(1);
    expect(onReport).toHaveBeenCalledWith(report);
  });

  it('reports a shortcut taken by another app and keeps the previous binding', () => {
    const { gs, mgr } = setup();
    mgr.apply(DEFAULT_HOTKEYS);
    gs.taken.add('Control+Alt+R');
    const report = mgr.apply({ ...DEFAULT_HOTKEYS, voice: 'Control+Alt+R' });
    const voice = report.results.find((r) => r.action === 'voice')!;
    expect(report.ok).toBe(false);
    expect(voice).toMatchObject({ status: 'in_use', keptPrevious: true, active: 'Alt+Command+R' });
    expect(voice.message).toContain('another app');
    expect(gs.isRegistered('Alt+Command+R')).toBe(true);
  });

  it('first-run failure has nothing to fall back to', () => {
    const { gs, mgr } = setup();
    gs.taken.add('Alt+Command+V');
    const r = mgr.apply(DEFAULT_HOTKEYS).results.find((x) => x.action === 'screenshot')!;
    expect(r).toMatchObject({ status: 'in_use', keptPrevious: false, active: null });
    expect(mgr.activeBindings()).toEqual({ quickText: 'Alt+Shift+Space', voice: 'Alt+Command+R' });
  });

  it('re-registers on change: unchanged keys stay, changed ones move, swaps work', () => {
    const { gs, mgr } = setup();
    mgr.apply(DEFAULT_HOTKEYS);
    gs.register.mockClear();
    const r = mgr.apply({
      quickText: 'Alt+Shift+Space',
      voice: 'Alt+Command+V',
      screenshot: 'Alt+Command+R',
    });
    expect(r.ok).toBe(true);
    expect(r.results.map((x) => x.status)).toEqual(['unchanged', 'registered', 'registered']);
    expect(gs.register).toHaveBeenCalledTimes(2);
    expect(mgr.activeBindings()).toEqual({
      quickText: 'Alt+Shift+Space',
      voice: 'Alt+Command+V',
      screenshot: 'Alt+Command+R',
    });
  });

  it('disables actions set to null and unregisters them', () => {
    const { gs, mgr } = setup();
    mgr.apply(DEFAULT_HOTKEYS);
    const r = mgr.apply({ ...DEFAULT_HOTKEYS, screenshot: null });
    expect(r.ok).toBe(true);
    expect(r.results[2]).toMatchObject({ status: 'disabled', active: null });
    expect(gs.isRegistered('Alt+Command+V')).toBe(false);
  });

  it('invalid / blocked / duplicate requests are reported without calling register', () => {
    const { gs, mgr } = setup();
    const r = mgr.apply({ quickText: 'Command+C', voice: 'Shift+R', screenshot: 'Alt+Shift+Space' });
    expect(r.results.map((x) => x.status)).toEqual(['blocked', 'invalid', 'registered']);
    expect(gs.register).toHaveBeenCalledTimes(1);
    const dup = mgr.apply({ quickText: 'Alt+Command+K', voice: 'Command+Alt+K', screenshot: null });
    expect(dup.results[1]).toMatchObject({ status: 'duplicate' });
  });

  it('a register() that throws is reported, not propagated', () => {
    const { gs, mgr } = setup();
    gs.register.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    const r = mgr.apply(DEFAULT_HOTKEYS);
    expect(r.results[0]).toMatchObject({ action: 'quickText', status: 'in_use', active: null });
    expect(r.results[1]).toMatchObject({ status: 'registered' });
  });

  it('debounces key-repeat and isolates handler errors', async () => {
    const { gs, handlers, clock, mgr } = setup();
    handlers.voice.mockImplementation(() => Promise.reject(new Error('mic')));
    mgr.apply(DEFAULT_HOTKEYS);
    gs.press('Alt+Command+R');
    gs.press('Alt+Command+R');
    expect(handlers.voice).toHaveBeenCalledTimes(1);
    clock.advance(500);
    expect(() => gs.press('Alt+Command+R')).not.toThrow();
    expect(handlers.voice).toHaveBeenCalledTimes(2);
  });

  it('dispose() unregisters everything it owns', () => {
    const { gs, mgr } = setup();
    mgr.apply(DEFAULT_HOTKEYS);
    gs.registered.set('Command+F9', () => {}); // someone else's
    mgr.dispose();
    expect([...gs.registered.keys()]).toEqual(['Command+F9']);
  });
});
