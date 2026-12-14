import { join } from 'node:path';
import { defineService } from '@core/services';
import { createWebController, setWebController } from '@core/web/controller';

/**
 * Web version (DECISIONS §34–35): serves the built renderer (out/renderer) through the remote tunnel listener and,
 * optionally, on a localhost port. Follows the `web` preference (off by default). `ANI_WEB_PORT` forces the local
 * listener port while the web version is on (e2e: 0 = random free port).
 */
export default defineService({
  id: 'web',
  order: 65,
  start({ rt, platform }) {
    const env = process.env.ANI_WEB_PORT;
    const ctl = createWebController({
      db: rt.db,
      bus: rt.bus,
      events: rt.events,
      rendererDir: join(__dirname, '../renderer'),
      userData: () => platform.paths.userData,
      localPortOverride: env !== undefined && env !== '' && !Number.isNaN(Number(env)) ? Number(env) : null,
      notify: (title, body) =>
        platform.notify({ title, body, onClick: () => platform.showMainWindow('/settings') }),
      logger: {
        warn: (m, meta) => console.warn(`[web] ${m}`, meta ?? ''),
        error: (m, meta) => console.error(`[web] ${m}`, meta ?? ''),
      },
    });
    setWebController(ctl);
    void ctl.sync();
    const off = rt.events.on('db:changed', (e) => {
      if (e.entities.includes('preferences')) void ctl.sync();
    });
    return async () => {
      off();
      setWebController(null);
      await ctl.stop();
    };
  },
});
