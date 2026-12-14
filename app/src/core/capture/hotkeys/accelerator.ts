/**
 * Electron accelerator parsing, normalisation and conflict detection (macOS).
 * Canonical form uses Electron names in macOS modifier order:
 * Control+Alt+Shift+Command+<Key>, e.g. "Alt+Shift+Space".
 */

export type Modifier = 'Control' | 'Alt' | 'Shift' | 'Command';
const MOD_ORDER: Modifier[] = ['Control', 'Alt', 'Shift', 'Command'];

const MODIFIER_ALIASES: Record<string, Modifier> = {
  command: 'Command',
  cmd: 'Command',
  commandorcontrol: 'Command',
  cmdorctrl: 'Command',
  super: 'Command',
  meta: 'Command',
  control: 'Control',
  ctrl: 'Control',
  alt: 'Alt',
  option: 'Alt',
  altgr: 'Alt',
  shift: 'Shift',
};

const NAMED_KEYS: Record<string, string> = {
  space: 'Space',
  tab: 'Tab',
  backspace: 'Backspace',
  delete: 'Delete',
  insert: 'Insert',
  return: 'Return',
  enter: 'Return',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  escape: 'Escape',
  esc: 'Escape',
  plus: 'Plus',
  capslock: 'Capslock',
  numlock: 'Numlock',
  scrolllock: 'Scrolllock',
  printscreen: 'PrintScreen',
  volumeup: 'VolumeUp',
  volumedown: 'VolumeDown',
  volumemute: 'VolumeMute',
  medianexttrack: 'MediaNextTrack',
  mediaprevioustrack: 'MediaPreviousTrack',
  mediastop: 'MediaStop',
  mediaplaypause: 'MediaPlayPause',
};

const PUNCTUATION = new Set([
  ')',
  '!',
  '@',
  '#',
  '$',
  '%',
  '^',
  '&',
  '*',
  '(',
  ':',
  ';',
  '<',
  '=',
  '>',
  '?',
  '_',
  '-',
  '[',
  ']',
  '{',
  '}',
  '|',
  '\\',
  '/',
  ',',
  '.',
  "'",
  '`',
  '~',
  '"',
]);
const STANDALONE_OK = /^(F([1-9]|1\d|2[0-4])|Volume\w+|Media\w+)$/;

export interface ParsedAccelerator {
  modifiers: Modifier[];
  key: string;
  canonical: string;
}

export type ParseResult = { ok: true; value: ParsedAccelerator } | { ok: false; error: string };

export function parseAccelerator(input: string): ParseResult {
  if (typeof input !== 'string' || !input.trim()) return { ok: false, error: 'Shortcut is empty.' };
  // "Plus" is the Electron name for '+', so a literal '+' can't be a key here.
  const parts = input.split('+').map((p) => p.trim());
  if (parts.some((p) => !p)) return { ok: false, error: `"${input}" is not a valid shortcut.` };
  const mods = new Set<Modifier>();
  let key: string | undefined;
  for (const raw of parts) {
    const mod = MODIFIER_ALIASES[raw.toLowerCase()];
    if (mod) {
      if (key) return { ok: false, error: 'Modifiers must come before the key.' };
      mods.add(mod);
      continue;
    }
    if (key) return { ok: false, error: 'A shortcut can have only one non-modifier key.' };
    const k = normalizeKey(raw);
    if (!k) return { ok: false, error: `Unknown key "${raw}".` };
    key = k;
  }
  if (!key) return { ok: false, error: 'Add a key after the modifiers.' };
  const modifiers = MOD_ORDER.filter((m) => mods.has(m));
  if (modifiers.length === 0 && !STANDALONE_OK.test(key)) {
    return { ok: false, error: 'Global shortcuts need at least one of ⌘ ⌥ ⌃.' };
  }
  if (modifiers.length === 1 && modifiers[0] === 'Shift' && !STANDALONE_OK.test(key)) {
    return { ok: false, error: '⇧ alone would block typing; add ⌘, ⌥ or ⌃.' };
  }
  return { ok: true, value: { modifiers, key, canonical: [...modifiers, key].join('+') } };
}

function normalizeKey(raw: string): string | undefined {
  if (/^[a-z0-9]$/i.test(raw)) return raw.toUpperCase();
  const f = /^f(\d{1,2})$/i.exec(raw);
  if (f && Number(f[1]) >= 1 && Number(f[1]) <= 24) return `F${Number(f[1])}`;
  const named = NAMED_KEYS[raw.toLowerCase()];
  if (named) return named;
  const num = /^num(\d|dec|add|sub|mult|div)$/i.exec(raw);
  if (num) return `num${num[1]!.toLowerCase()}`;
  if (raw.length === 1 && PUNCTUATION.has(raw)) return raw;
  return undefined;
}

export function normalizeAccelerator(input: string): string | undefined {
  const r = parseAccelerator(input);
  return r.ok ? r.value.canonical : undefined;
}

const MAC_SYMBOLS: Record<Modifier, string> = { Control: '⌃', Alt: '⌥', Shift: '⇧', Command: '⌘' };
const KEY_SYMBOLS: Record<string, string> = {
  Return: '↩',
  Tab: '⇥',
  Backspace: '⌫',
  Delete: '⌦',
  Escape: '⎋',
  Up: '↑',
  Down: '↓',
  Left: '←',
  Right: '→',
  Plus: '+',
};

/** "Alt+Shift+Space" → "⌥⇧Space" for display in Settings. */
export function formatAcceleratorMac(input: string): string {
  const r = parseAccelerator(input);
  if (!r.ok) return input;
  return r.value.modifiers.map((m) => MAC_SYMBOLS[m]).join('') + (KEY_SYMBOLS[r.value.key] ?? r.value.key);
}

export type ConflictSeverity = 'error' | 'warning';

export interface ReservedShortcut {
  accelerator: string;
  owner: string;
  severity: ConflictSeverity;
}

/**
 * Shortcuts macOS (or every app) already uses. `error` = we refuse to bind it
 * globally (it would break basic editing everywhere); `warning` = allowed,
 * but the system feature will lose it or our binding may silently not fire.
 */
export const MAC_RESERVED: ReservedShortcut[] = [
  { accelerator: 'Command+Space', owner: 'Spotlight', severity: 'warning' },
  { accelerator: 'Alt+Command+Space', owner: 'Finder search window', severity: 'warning' },
  { accelerator: 'Control+Space', owner: 'Input source switching', severity: 'warning' },
  { accelerator: 'Control+Alt+Space', owner: 'Input source switching', severity: 'warning' },
  { accelerator: 'Command+Tab', owner: 'App switcher', severity: 'error' },
  { accelerator: 'Shift+Command+Tab', owner: 'App switcher', severity: 'error' },
  { accelerator: 'Command+`', owner: 'Window switcher', severity: 'error' },
  { accelerator: 'Shift+Command+3', owner: 'Screenshot', severity: 'warning' },
  { accelerator: 'Shift+Command+4', owner: 'Screenshot', severity: 'warning' },
  { accelerator: 'Shift+Command+5', owner: 'Screenshot toolbar', severity: 'warning' },
  { accelerator: 'Shift+Command+6', owner: 'Touch Bar screenshot', severity: 'warning' },
  { accelerator: 'Control+Shift+Command+3', owner: 'Screenshot to clipboard', severity: 'warning' },
  { accelerator: 'Control+Shift+Command+4', owner: 'Screenshot to clipboard', severity: 'warning' },
  { accelerator: 'Control+Command+Q', owner: 'Lock screen', severity: 'error' },
  { accelerator: 'Alt+Command+Escape', owner: 'Force Quit', severity: 'error' },
  { accelerator: 'Control+Command+Space', owner: 'Emoji & Symbols', severity: 'warning' },
  { accelerator: 'Control+Command+F', owner: 'Full screen', severity: 'warning' },
  { accelerator: 'Alt+Command+D', owner: 'Show/hide Dock', severity: 'warning' },
  { accelerator: 'Control+Up', owner: 'Mission Control', severity: 'warning' },
  { accelerator: 'Control+Down', owner: 'App windows', severity: 'warning' },
  { accelerator: 'Control+Left', owner: 'Move between Spaces', severity: 'warning' },
  { accelerator: 'Control+Right', owner: 'Move between Spaces', severity: 'warning' },
  { accelerator: 'Shift+Command+Q', owner: 'Log out', severity: 'error' },
  { accelerator: 'Alt+Shift+Command+Q', owner: 'Log out immediately', severity: 'error' },
];

const RESERVED_INDEX = new Map(MAC_RESERVED.map((r) => [normalizeAccelerator(r.accelerator)!, r]));

export interface AcceleratorIssue {
  severity: ConflictSeverity;
  code: 'invalid' | 'reserved' | 'app_standard' | 'option_letter' | 'duplicate';
  message: string;
}

/** Issues for a single accelerator, independent of other bindings. */
export function checkAccelerator(input: string): { canonical?: string; issues: AcceleratorIssue[] } {
  const r = parseAccelerator(input);
  if (!r.ok) return { issues: [{ severity: 'error', code: 'invalid', message: r.error }] };
  const { canonical, modifiers, key } = r.value;
  const issues: AcceleratorIssue[] = [];
  const reserved = RESERVED_INDEX.get(canonical);
  if (reserved) {
    issues.push({
      severity: reserved.severity,
      code: 'reserved',
      message: `${formatAcceleratorMac(canonical)} is used by macOS (${reserved.owner}).`,
    });
  }
  if (modifiers.length === 1 && modifiers[0] === 'Command' && key.length === 1) {
    issues.push({
      severity: 'error',
      code: 'app_standard',
      message: `${formatAcceleratorMac(canonical)} is a standard app shortcut; a global binding would break it in every app.`,
    });
  }
  if (
    modifiers.every((m) => m === 'Alt' || m === 'Shift') &&
    modifiers.includes('Alt') &&
    /^[A-Z0-9]$|^[^\w]$/.test(key)
  ) {
    issues.push({
      severity: 'warning',
      code: 'option_letter',
      message: `${formatAcceleratorMac(canonical)} types a special character on Mac keyboards; you will no longer be able to type it.`,
    });
  }
  return { canonical, issues };
}
