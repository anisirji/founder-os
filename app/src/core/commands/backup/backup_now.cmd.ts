import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { backupService } from '../../backup/backups';
import { getConnectRuntime } from '../../importexport/runtimePort';
import { getPreference } from '../../preferences/read';
import { backupInfo, pickInfo } from './schemas';

/** One-click backup: SQLite `VACUUM INTO` copy + attachment manifest in <userData>/backups (newest 14 kept). */
const command = defineCommand({
  name: 'backup_now',
  description: 'Make a backup of the database now.',
  input: z.object({}),
  output: backupInfo.extend({ pruned: z.array(z.string()) }),
  mutates: false,
  exposeToAi: false,
  async run(ctx) {
    const { sqlite, events } = getConnectRuntime();
    try {
      const b = await backupService(sqlite, getPreference(ctx.db, 'work.timezone'), () => ctx.now).backupNow({
        kind: 'manual',
      });
      events.emit('backups:changed', { id: b.id });
      return { ...pickInfo(b), pruned: b.pruned };
    } catch (e) {
      throw new CommandError('internal', `Backup failed: ${(e as Error).message}`);
    }
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    backup_now: typeof command;
  }
}
