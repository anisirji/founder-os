import type { AnyWorker } from './define';

/** Auto-discovery of `src/core/**\/<type>.worker.ts` files (default export = defineWorker(...)). */
const modules = import.meta.glob<AnyWorker>('../**/*.worker.ts', { eager: true, import: 'default' });

export function discoverWorkers(): AnyWorker[] {
  const seen = new Set<string>();
  return Object.entries(modules).map(([path, w]) => {
    const file = path
      .split('/')
      .pop()!
      .replace(/\.worker\.ts$/, '');
    if (!w || typeof w.run !== 'function') throw new Error(`${path} must default-export defineWorker(...)`);
    if (w.type !== file) throw new Error(`Worker type "${w.type}" must match its file name (${path})`);
    if (seen.has(w.type)) throw new Error(`Duplicate worker type: ${w.type}`);
    seen.add(w.type);
    return w;
  });
}
