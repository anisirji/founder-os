import type { ServiceCtx, ServiceDef, StopFn } from './defineService';

export { defineService } from './defineService';
export type { ServiceCtx, ServiceDef, StopFn } from './defineService';

const modules = import.meta.glob<ServiceDef>('./**/*.service.ts', { eager: true, import: 'default' });

export function discoverCoreServices(): ServiceDef[] {
  return validate(modules);
}

export function validate(mods: Record<string, ServiceDef>): ServiceDef[] {
  return Object.entries(mods).map(([path, def]) => {
    const file = path
      .split('/')
      .pop()!
      .replace(/\.service\.ts$/, '');
    if (!def || typeof def.start !== 'function')
      throw new Error(`${path} must default-export defineService(...)`);
    if (def.id !== file) throw new Error(`Service id "${def.id}" must match its file name (${path})`);
    return def;
  });
}

/** Starts services in order; a failing service is logged and skipped, never blocks boot. */
export async function startServices(defs: ServiceDef[], ctx: ServiceCtx): Promise<StopFn> {
  const stops: StopFn[] = [];
  const sorted = [...defs].sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.id.localeCompare(b.id));
  for (const def of sorted) {
    try {
      const stop = await def.start(ctx);
      if (typeof stop === 'function') stops.push(stop);
    } catch (err) {
      console.error(`[services] ${def.id} failed to start`, err);
    }
  }
  return async () => {
    for (const stop of stops.reverse()) {
      try {
        await stop();
      } catch (err) {
        console.error('[services] stop failed', err);
      }
    }
  };
}
