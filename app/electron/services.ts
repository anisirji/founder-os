import { discoverCoreServices, validate, type ServiceDef } from '@core/services';

/** Electron-side services (may import 'electron'): electron/services/<id>.service.ts */
const electronModules = import.meta.glob<ServiceDef>('./services/*.service.ts', {
  eager: true,
  import: 'default',
});

export function discoverAllServices(): ServiceDef[] {
  const all = [...discoverCoreServices(), ...validate(electronModules)];
  const ids = new Set<string>();
  for (const s of all) {
    if (ids.has(s.id)) throw new Error(`Duplicate service id ${s.id}`);
    ids.add(s.id);
  }
  return all;
}
