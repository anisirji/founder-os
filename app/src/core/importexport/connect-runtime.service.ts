import type { ServiceDef } from '../services';
import { setConnectRuntime } from './runtimePort';

/** Publishes the runtime to the connect-domain commands (import as actor `import`, MCP approvals, restore). */
// Plain object with a type-only import: importing defineService here would be circular with services.ts' glob.
export default {
  id: 'connect-runtime',
  order: 1,
  start({ rt }) {
    setConnectRuntime({ bus: rt.bus, db: rt.db, sqlite: rt.sqlite, events: rt.events });
    return () => setConnectRuntime(null);
  },
} satisfies ServiceDef;
