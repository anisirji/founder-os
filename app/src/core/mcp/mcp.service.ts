import type { ServiceDef } from '../services';
import { version } from '../../../package.json';
import { createMcpController, setMcpController } from './controller';

/** Local MCP server (SPEC §11) + remote access (DECISIONS §32): follow the `mcp*` preferences; off by default. */
// Plain object with a type-only import: importing defineService here would be circular with services.ts' glob.
export default {
  id: 'mcp',
  order: 60,
  start({ rt }) {
    const env = process.env.ANI_MCP_PORT;
    const ctl = createMcpController({
      db: rt.db,
      bus: rt.bus,
      events: rt.events,
      version,
      portOverride: env !== undefined && env !== '' && !Number.isNaN(Number(env)) ? Number(env) : null,
      logger: {
        info: () => {},
        warn: (m, meta) => console.warn(`[mcp] ${m}`, meta ?? ''),
        error: (m, meta) => console.error(`[mcp] ${m}`, meta ?? ''),
      },
    });
    setMcpController(ctl);
    void ctl.sync();
    const off = rt.events.on('db:changed', (e) => {
      if (e.entities.includes('preferences')) void ctl.sync();
    });
    // The named-tunnel token lives in safeStorage: restart the tunnel when it changes.
    const offSecrets = rt.events.on('secrets:changed', (e) => {
      if (e.name === 'mcp.tunnel_token') void ctl.sync();
    });
    return async () => {
      off();
      offSecrets();
      setMcpController(null);
      await ctl.stop();
    };
  },
} satisfies ServiceDef;
