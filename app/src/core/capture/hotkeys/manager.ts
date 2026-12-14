import { silentLogger, systemClock, type Clock, type Logger } from '../types.js';
import { checkAccelerator, formatAcceleratorMac, type AcceleratorIssue } from './accelerator.js';

export type HotkeyAction = 'quickText' | 'voice' | 'screenshot';
export const HOTKEY_ACTIONS: readonly HotkeyAction[] = ['quickText', 'voice', 'screenshot'];

/** null or '' disables the action. Stored in preferences under PREF_KEY_HOTKEYS. */
export type HotkeyBindings = Record<HotkeyAction, string | null>;

export const PREF_KEY_HOTKEYS = 'hotkeys';

/** DECISIONS #10: ⌥⇧Space quick text, ⌥⌘R voice, ⌥⌘V screenshot. */
export const DEFAULT_HOTKEYS: HotkeyBindings = {
  quickText: 'Alt+Shift+Space',
  voice: 'Alt+Command+R',
  screenshot: 'Alt+Command+V',
};

export const HOTKEY_LABELS: Record<HotkeyAction, string> = {
  quickText: 'Quick text capture',
  voice: 'Start/stop voice dump',
  screenshot: 'Paste screenshot to Inbox',
};

/** Subset of Electron's globalShortcut. */
export interface GlobalShortcutLike {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
  isRegistered(accelerator: string): boolean;
}

export type HotkeyStatus =
  'registered' | 'unchanged' | 'disabled' | 'invalid' | 'blocked' | 'duplicate' | 'in_use';

export interface HotkeyResult {
  action: HotkeyAction;
  requested: string | null;
  /** What is actually bound now (may be the previous binding if the new one failed). */
  active: string | null;
  status: HotkeyStatus;
  keptPrevious: boolean;
  message?: string;
  warnings: AcceleratorIssue[];
}

export interface HotkeyReport {
  ok: boolean;
  results: HotkeyResult[];
}

/** Pure validation used by Settings before saving (no side effects). */
export function validateBindings(
  bindings: Partial<HotkeyBindings>,
): Record<HotkeyAction, { canonical: string | null; issues: AcceleratorIssue[] }> {
  const out = {} as Record<HotkeyAction, { canonical: string | null; issues: AcceleratorIssue[] }>;
  const seen = new Map<string, HotkeyAction>();
  for (const action of HOTKEY_ACTIONS) {
    const raw = bindings[action];
    if (raw === null || raw === undefined || raw.trim() === '') {
      out[action] = { canonical: null, issues: [] };
      continue;
    }
    const { canonical, issues } = checkAccelerator(raw);
    if (canonical) {
      const other = seen.get(canonical);
      if (other) {
        issues.push({
          severity: 'error',
          code: 'duplicate',
          message: `${formatAcceleratorMac(canonical)} is already used for "${HOTKEY_LABELS[other]}".`,
        });
      } else {
        seen.set(canonical, action);
      }
    }
    out[action] = { canonical: canonical ?? null, issues };
  }
  return out;
}

export interface HotkeyManagerDeps {
  globalShortcut: GlobalShortcutLike;
  handlers: Record<HotkeyAction, () => void | Promise<void>>;
  logger?: Logger;
  clock?: Clock;
  /** Ignore repeated fires of the same action within this window (key repeat). Default 400 ms. */
  debounceMs?: number;
  /** Called after every apply() — e.g. push to the Settings UI / show a toast. */
  onReport?: (report: HotkeyReport) => void;
}

/**
 * Owns this app's global shortcuts. Call apply() at app ready and whenever the
 * `hotkeys` preference changes; dispose() on will-quit.
 */
export class HotkeyManager {
  private readonly active = new Map<HotkeyAction, string>();
  private readonly lastFired = new Map<HotkeyAction, number>();
  private readonly logger: Logger;
  private readonly clock: Clock;
  private readonly debounceMs: number;
  private lastReport: HotkeyReport = { ok: true, results: [] };

  constructor(private readonly deps: HotkeyManagerDeps) {
    this.logger = deps.logger ?? silentLogger;
    this.clock = deps.clock ?? systemClock;
    this.debounceMs = deps.debounceMs ?? 400;
  }

  get report(): HotkeyReport {
    return this.lastReport;
  }

  activeBindings(): Partial<Record<HotkeyAction, string>> {
    return Object.fromEntries(this.active);
  }

  apply(bindings: Partial<HotkeyBindings>): HotkeyReport {
    const gs = this.deps.globalShortcut;
    const validated = validateBindings(bindings);
    const previous = new Map(this.active);

    // Desired canonical per action, or a failure status decided before registering.
    const plan = new Map<
      HotkeyAction,
      { want: string | null; status?: HotkeyStatus; message?: string; warnings: AcceleratorIssue[] }
    >();
    for (const action of HOTKEY_ACTIONS) {
      const v = validated[action];
      const errors = v.issues.filter((i) => i.severity === 'error');
      const warnings = v.issues.filter((i) => i.severity === 'warning');
      if (v.canonical === null && errors.length === 0) {
        plan.set(action, { want: null, status: 'disabled', warnings });
      } else if (errors.length > 0) {
        const first = errors[0]!;
        const status: HotkeyStatus =
          first.code === 'invalid' ? 'invalid' : first.code === 'duplicate' ? 'duplicate' : 'blocked';
        plan.set(action, { want: null, status, message: first.message, warnings });
      } else {
        plan.set(action, { want: v.canonical, warnings });
      }
    }

    // Phase 1: unregister everything that changes (so swaps between actions work).
    for (const action of HOTKEY_ACTIONS) {
      const cur = this.active.get(action);
      const p = plan.get(action)!;
      if (cur && cur !== p.want) {
        this.safeUnregister(cur);
        this.active.delete(action);
      }
    }

    // Phase 2: register new bindings.
    const results: HotkeyResult[] = [];
    const failed: HotkeyAction[] = [];
    for (const action of HOTKEY_ACTIONS) {
      const p = plan.get(action)!;
      const requested = bindings[action] ?? null;
      if (p.want && this.active.get(action) === p.want && gs.isRegistered(p.want)) {
        results.push({
          action,
          requested,
          active: p.want,
          status: 'unchanged',
          keptPrevious: false,
          warnings: p.warnings,
        });
        continue;
      }
      if (!p.want) {
        results.push({
          action,
          requested,
          active: null,
          status: p.status ?? 'disabled',
          keptPrevious: false,
          message: p.message,
          warnings: p.warnings,
        });
        if (p.status !== 'disabled') failed.push(action);
        continue;
      }
      const ok = this.tryRegister(action, p.want);
      if (ok) {
        results.push({
          action,
          requested,
          active: p.want,
          status: 'registered',
          keptPrevious: false,
          warnings: p.warnings,
        });
      } else {
        results.push({
          action,
          requested,
          active: null,
          status: 'in_use',
          keptPrevious: false,
          message: `${formatAcceleratorMac(p.want)} could not be registered — another app is probably using it.`,
          warnings: p.warnings,
        });
        failed.push(action);
      }
    }

    // Phase 3: for failures, fall back to the previous working binding if it is still free.
    for (const action of failed) {
      const prev = previous.get(action);
      const res = results.find((r) => r.action === action)!;
      const usedByUs = [...this.active.values()].includes(prev ?? '');
      if (prev && !usedByUs && this.tryRegister(action, prev)) {
        res.active = prev;
        res.keptPrevious = true;
        res.message = `${res.message ?? 'Shortcut not changed.'} Kept ${formatAcceleratorMac(prev)}.`;
      }
    }

    const report: HotkeyReport = {
      ok: results.every(
        (r) => r.status === 'registered' || r.status === 'unchanged' || r.status === 'disabled',
      ),
      results,
    };
    for (const r of results) {
      if (
        r.status === 'in_use' ||
        r.status === 'invalid' ||
        r.status === 'blocked' ||
        r.status === 'duplicate'
      ) {
        this.logger.warn('hotkey not registered', {
          action: r.action,
          requested: r.requested,
          status: r.status,
          keptPrevious: r.keptPrevious,
        });
      }
    }
    this.lastReport = report;
    this.deps.onReport?.(report);
    return report;
  }

  /** Unregister everything this manager registered (call on will-quit). */
  dispose(): void {
    for (const acc of this.active.values()) this.safeUnregister(acc);
    this.active.clear();
  }

  private tryRegister(action: HotkeyAction, accelerator: string): boolean {
    // eslint-disable-next-line no-useless-assignment -- explicit default kept for readability
    let ok = false;
    try {
      ok = this.deps.globalShortcut.register(accelerator, () => this.fire(action));
    } catch (err) {
      this.logger.warn('globalShortcut.register threw', { action, accelerator, error: String(err) });
      ok = false;
    }
    if (ok) this.active.set(action, accelerator);
    return ok;
  }

  private safeUnregister(accelerator: string): void {
    try {
      this.deps.globalShortcut.unregister(accelerator);
    } catch (err) {
      this.logger.warn('globalShortcut.unregister threw', { accelerator, error: String(err) });
    }
  }

  private fire(action: HotkeyAction): void {
    const now = this.clock.now().getTime();
    const last = this.lastFired.get(action);
    if (last !== undefined && now - last < this.debounceMs) return;
    this.lastFired.set(action, now);
    try {
      const r = this.deps.handlers[action]();
      if (r && typeof (r as Promise<void>).catch === 'function') {
        (r as Promise<void>).catch((err: unknown) =>
          this.logger.error('hotkey handler failed', { action, error: String(err) }),
        );
      }
    } catch (err) {
      this.logger.error('hotkey handler failed', { action, error: String(err) });
    }
  }
}

/** Merge a stored preference value with defaults (missing keys → default; null/'' → disabled). */
export function resolveHotkeyPreference(stored: unknown): HotkeyBindings {
  const out: HotkeyBindings = { ...DEFAULT_HOTKEYS };
  if (stored && typeof stored === 'object') {
    for (const action of HOTKEY_ACTIONS) {
      const v = (stored as Record<string, unknown>)[action];
      if (v === null || v === '') out[action] = null;
      else if (typeof v === 'string') out[action] = v;
    }
  }
  return out;
}
