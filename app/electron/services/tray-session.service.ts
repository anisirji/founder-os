import { defineService } from '@core/services';
import { appNow } from '@core/scheduler/clock';
import { refreshTray } from '@core/sessions/ops';

const WATCH = ['sessions', 'tasks', 'projects'];

/**
 * Menu-bar title "▶ Interview prep 0:35" and dropdown status (DECISIONS §18). Session commands refresh it
 * after commit and the scheduler tick every 30 s; this also covers undo, imports and task renames.
 */
export default defineService({
  id: 'tray-session',
  order: 1,
  start({ rt }) {
    refreshTray(rt.db, appNow());
    return rt.events.on('db:changed', (e) => {
      if (e.entities.some((x) => WATCH.includes(x))) refreshTray(rt.db, appNow());
    });
  },
});
