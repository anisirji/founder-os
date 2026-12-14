import { defaultFilter } from 'cmdk';
import type { PaletteAction } from './define';

export interface PaletteGroup {
  section: string;
  actions: PaletteAction[];
}

type Scorer = (value: string, search: string, keywords?: string[]) => number;

/** Dynamic (parser) actions at or above this `order` are fallbacks (e.g. "Ask AI: …") and always rank last. */
const FALLBACK_ORDER = 500;

const sectionOf = (a: PaletteAction) => a.section ?? 'Actions';

/**
 * Filters and orders the ⌘K list ourselves (cmdk sorts items inside a group but never reorders the groups,
 * so the best match could sit below a weaker group and not be selected first).
 *
 * - Empty query: static actions grouped by section in registry order.
 * - Otherwise every action gets a score: a static action uses cmdk's fuzzy score over title, id and keywords
 *   (0 = hidden); a parser action was produced for this exact text, so it outranks any static match, except
 *   fallbacks (`order >= 500`), which stay visible but last. Groups are ordered by their best item and items by
 *   score, so the first rendered item is the best one and cmdk selects it.
 */
export function rankPalette(
  dynamic: PaletteAction[],
  statics: PaletteAction[],
  query: string,
  score: Scorer = defaultFilter,
): PaletteGroup[] {
  const q = query.trim();
  const scored: { a: PaletteAction; s: number; i: number }[] = [];
  if (!q) statics.forEach((a, i) => scored.push({ a, s: 1, i }));
  else {
    dynamic.forEach((a, i) => {
      const order = a.order ?? 100;
      scored.push({ a, s: order >= FALLBACK_ORDER ? -1 : 2 - order / 1000, i });
    });
    statics.forEach((a, i) => {
      const s = score(`${a.title} ${a.id}`, q, a.keywords ?? []);
      if (s > 0) scored.push({ a, s, i: dynamic.length + i });
    });
  }
  scored.sort((x, y) => y.s - x.s || x.i - y.i);
  const groups = new Map<string, PaletteAction[]>();
  for (const { a } of scored) {
    const key = sectionOf(a);
    const list = groups.get(key);
    if (list) list.push(a);
    else groups.set(key, [a]);
  }
  return [...groups.entries()].map(([section, actions]) => ({ section, actions }));
}
