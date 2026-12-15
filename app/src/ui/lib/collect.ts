import type { ComponentType } from 'react';

export interface SectionMeta {
  /** stable id, also used as DOM id for deep links (#settings-<id>) */
  id: string;
  title: string;
  /** lower first; see CONVENTIONS.md for the reserved ranges */
  order: number;
  /** Settings tab the section belongs to (pages/Settings/groups.ts); other pages ignore it */
  group?: string;
  /** hidden in the web version (DECISIONS §34): Mac-only settings such as global hotkeys or launch at login */
  desktopOnly?: boolean;
  /** shown only in the live demo (src/ui/demo) */
  demoOnly?: boolean;
}

export interface SectionModule {
  default: ComponentType;
  section: SectionMeta;
}

export interface CollectedSection extends SectionMeta {
  Component: ComponentType;
}

/**
 * Turns an eager `import.meta.glob('./sections/*.tsx', { eager: true })` result into an ordered list.
 * Each section file: `export const section = { id, title, order }` + `export default function …`.
 */
export function collectSections(modules: Record<string, unknown>): CollectedSection[] {
  const out: CollectedSection[] = [];
  for (const [path, mod] of Object.entries(modules)) {
    const m = mod as Partial<SectionModule>;
    if (!m.default || !m.section) {
      console.warn(`[sections] ${path} must export default component and \`section\` meta`);
      continue;
    }
    if (m.section.desktopOnly && (globalThis as { __aniWeb?: boolean }).__aniWeb === true) continue;
    const demo = (globalThis as { __aniDemo?: { hiddenSections?: string[] } }).__aniDemo;
    if (m.section.demoOnly && !demo) continue;
    if (demo?.hiddenSections?.includes(m.section.id)) continue;
    out.push({ ...m.section, Component: m.default });
  }
  const ids = new Set<string>();
  for (const s of out) {
    if (ids.has(s.id)) console.warn(`[sections] duplicate section id ${s.id}`);
    ids.add(s.id);
  }
  return out.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}
