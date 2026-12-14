import { z } from 'zod';
import { defineCommand } from '../../bus/types';
import { backupService } from '../../backup/backups';
import { getConnectRuntime } from '../../importexport/runtimePort';
import { getPreference } from '../../preferences/read';
import { backupInfo, pickInfo } from './schemas';

/** Backups on disk, newest first. */
const command = defineCommand({
  name: 'list_backups',
  description: 'List the stored backups, newest first.',
  input: z.object({}),
  output: z.object({ backups: z.array(backupInfo), last_backup_at: z.string().nullable() }),
  mutates: false,
  exposeToAi: false,
  async run(ctx) {
    const svc = backupService(getConnectRuntime().sqlite, getPreference(ctx.db, 'work.timezone'));
    const all = await svc.listBackups();
    return {
      backups: all.map(pickInfo),
      last_backup_at: all.find((b) => b.kind !== 'pre-restore')?.created_at ?? null,
    };
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    list_backups: typeof command;
  }
}
