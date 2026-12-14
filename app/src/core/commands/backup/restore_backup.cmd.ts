import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { allTables } from '../../db/registry';
import { backupService, restoreIntoLive } from '../../backup/backups';
import { RestoreError } from '../../importexport/backup';
import { getConnectRuntime } from '../../importexport/runtimePort';
import { getPreference } from '../../preferences/read';

/**
 * Restore a backup (SPEC §8 one-click restore). `confirm: false` validates it and returns its counts.
 * `confirm: true` first takes a `pre-restore` safety backup, then replaces the data in one transaction.
 * Not undoable with ⌘Z (restore the safety backup instead).
 */
const command = defineCommand({
  name: 'restore_backup',
  description: 'Restore the database from a backup (validate first; confirm to apply).',
  input: z.object({ id: z.string().min(1), confirm: z.boolean().default(false) }),
  output: z.object({
    restored: z.boolean(),
    id: z.string(),
    counts: z.record(z.string(), z.number()),
    safety_backup_id: z.string().nullable(),
    missing_attachments: z.array(z.string()),
  }),
  mutates: false,
  exposeToAi: false,
  async run(ctx, input) {
    const rt = getConnectRuntime();
    const svc = backupService(rt.sqlite, getPreference(ctx.db, 'work.timezone'), () => ctx.now);
    const backup = (await svc.listBackups()).find((b) => b.id === input.id);
    if (!backup) throw new CommandError('not_found', `No backup with id ${input.id}`, 'id');
    const check = svc.validate(backup.dbPath);
    if (!check.ok)
      throw new CommandError('invalid_backup', `Backup is not restorable: ${check.errors.join('; ')}`);
    if (!input.confirm)
      return {
        restored: false,
        id: backup.id,
        counts: check.counts,
        safety_backup_id: null,
        missing_attachments: [],
      };
    try {
      const safety = await svc.backupNow({ kind: 'pre-restore' });
      const res = restoreIntoLive(rt.sqlite, rt.db, backup.dbPath);
      rt.events.emit('db:changed', {
        batchId: `restore:${backup.id}`,
        command: 'restore_backup',
        actor: 'system',
        entities: [...allTables().keys()],
        changeCount: Object.values(res.counts).reduce((s, n) => s + n, 0),
      });
      rt.events.emit('backups:changed', { id: backup.id });
      return {
        restored: true,
        id: backup.id,
        counts: res.counts,
        safety_backup_id: safety.id,
        missing_attachments: [],
      };
    } catch (e) {
      if (e instanceof RestoreError) throw new CommandError(e.code, e.message);
      throw new CommandError('internal', `Restore failed: ${(e as Error).message}`);
    }
  },
});

export default command;

declare module '@shared/commands' {
  interface CommandMap {
    restore_backup: typeof command;
  }
}
