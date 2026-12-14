import type { LucideIcon } from 'lucide-react';
import type { NavigateFunction } from 'react-router-dom';
import type { run } from '../lib/ani';
import type { toast } from '../components/toast';

export interface PaletteCtx {
  navigate: NavigateFunction;
  /** typed command call (same as lib/ani run) */
  run: typeof run;
  toast: typeof toast;
  /** the text currently typed in the palette */
  query: string;
  close(): void;
}

export interface PaletteAction {
  /** globally unique, `<domain>.<verb>` e.g. "tasks.quick_add" */
  id: string;
  title: string;
  /** group heading, e.g. "Navigate", "Tasks", "Timer" */
  section?: string;
  keywords?: string[];
  /** display-only hint, e.g. "⌘J" */
  shortcut?: string;
  icon?: LucideIcon;
  /** lower sorts first inside its section (default 100) */
  order?: number;
  run(ctx: PaletteCtx): void | Promise<void>;
}

/**
 * Turns free text into dynamic actions ("add task draft the proposal 90m Client work").
 * Return [] when the text is not for you. Parsers run locally on every keystroke — keep them fast.
 */
export interface PaletteParser {
  id: string;
  parse(text: string): PaletteAction[];
}

export const defineAction = (a: PaletteAction): PaletteAction => a;
export const defineParser = (p: PaletteParser): PaletteParser => p;
