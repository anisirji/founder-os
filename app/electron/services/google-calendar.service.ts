import { app, powerMonitor, shell } from 'electron';
import { defineService } from '@core/services';
import { createCalendarIntegration, setCalendarIntegration } from '@core/calendar/integration';

/**
 * Google Calendar sync (SPEC §10): every 10 min, on window focus and after wake. Rebuilt when the client ID,
 * secret or all-day setting changes. Does nothing until the owner configures a client in Settings.
 */
export default defineService({
  id: 'google-calendar',
  order: 70,
  start({ rt }) {
    const integration = createCalendarIntegration({
      db: rt.db,
      bus: rt.bus,
      events: rt.events,
      openExternal: (url) => shell.openExternal(url),
      logger: {
        debug: () => {},
        info: () => {},
        warn: (m, meta) => console.warn(`[gcal] ${m}`, meta ?? ''),
        error: (m, meta) => console.error(`[gcal] ${m}`, meta ?? ''),
      },
    });
    setCalendarIntegration(integration);
    const reload = () => void integration.reload().catch((e) => console.error('[gcal] reload failed', e));
    reload();
    const offPrefs = rt.events.on('db:changed', (e) => {
      if (e.entities.includes('preferences')) reload();
    });
    const offSecrets = rt.events.on('secrets:changed', (e) => {
      if (e.name.startsWith('google.')) reload();
    });
    const onFocus = () => void integration.get().then((g) => g?.scheduler.onFocus());
    const onResume = () => void integration.get().then((g) => g?.scheduler.onOnline());
    app.on('browser-window-focus', onFocus);
    powerMonitor.on('resume', onResume);
    return () => {
      offPrefs();
      offSecrets();
      app.off('browser-window-focus', onFocus);
      powerMonitor.off('resume', onResume);
      integration.stop();
      setCalendarIntegration(null);
    };
  },
});
