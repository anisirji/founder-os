import type { PaletteAction, PaletteParser } from './define';

/**
 * Auto-collected from anywhere under src/ui:
 *   *.action.ts(x)  → default export: PaletteAction | PaletteAction[]
 *   *.parser.ts     → default export: PaletteParser
 */
const actionModules = import.meta.glob<PaletteAction | PaletteAction[]>('../**/*.action.{ts,tsx}', {
  eager: true,
  import: 'default',
});
const parserModules = import.meta.glob<PaletteParser>('../**/*.parser.ts', {
  eager: true,
  import: 'default',
});

export const paletteActions: PaletteAction[] = Object.values(actionModules)
  .flat()
  .sort((a, b) => (a.section ?? '').localeCompare(b.section ?? '') || (a.order ?? 100) - (b.order ?? 100));

export const paletteParsers: PaletteParser[] = Object.values(parserModules);
