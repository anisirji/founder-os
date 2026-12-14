import { getPreference } from '../preferences/read';
import type { ServiceDef } from '../services';
import { backupService } from './backups';

const HOUR = 3_600_000;

/** Daily backup on launch and then hourly checks (at most one per local day; keeps the newest 14). */
// Plain object with a type-only import: importing defineService here would be circular with services.ts' glob.
export default {
  id: 'backup-daily',
  order: 90,
  start({ rt }) {
    const run = async () => {
      try {
        const svc = backupService(rt.sqlite, getPreference(rt.db, 'work.timezone'));
        const made = await svc.runDailyBackupIfDue();
        if (made) rt.events.emit('backups:changed', { id: made.id });
      } catch (err) {
        console.error('[backup] daily backup failed', err);
      }
    };
    const first = setTimeout(() => void run(), 20_000);
    const timer = setInterval(() => void run(), HOUR);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  },
} satisfies ServiceDef;

declare module '@shared/events' {
  interface AniEvents {
    /** a backup was written or restored */
    'backups:changed': { id: string };
  }
}
