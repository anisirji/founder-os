import { powerMonitor } from 'electron';
import { defineService } from '@core/services';
import { appNow } from '@core/scheduler/clock';
import { createScheduler, setScheduler, type PowerEvent } from '@core/scheduler/scheduler';

const TICK_MS = 30_000;
const LAUNCH_DELAY_MS = 1500;

/**
 * Tracking scheduler (SPEC §5.1): launch recovery (crash / quit / sleep gap → one catch-up), a 30 s tick
 * (heartbeat, check-ins, block reminders, idle nudge, tray), and powerMonitor suspend / resume /
 * lock-screen / unlock-screen. Every decision is recomputed from the DB on each tick.
 */
export default defineService({
  id: 'scheduler',
  order: 20,
  start({ rt }) {
    const scheduler = createScheduler({
      db: rt.db,
      bus: rt.bus,
      now: appNow,
      idleSeconds: () => powerMonitor.getSystemIdleTime(),
    });
    setScheduler(scheduler);
    // Let the main window open first (a due check-in opens the mini window right away).
    const first = setTimeout(() => void scheduler.launch(), LAUNCH_DELAY_MS);

    const timer = setInterval(() => void scheduler.tick(), TICK_MS);
    const events: PowerEvent[] = ['suspend', 'resume', 'lock-screen', 'unlock-screen'];
    const handlers = events.map((ev) => {
      const fn = () => void scheduler.power(ev);
      powerMonitor.on(ev as 'suspend', fn);
      return () => powerMonitor.removeListener(ev as 'suspend', fn);
    });
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      handlers.forEach((off) => off());
      scheduler.heartbeat();
      setScheduler(null);
    };
  },
});
