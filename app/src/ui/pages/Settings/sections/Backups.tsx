import { useEffect, useState } from 'react';
import type { SectionMeta } from '../../../lib/collect';
import { Button } from '../../../components/ui/button';
import { toast } from '../../../components/toast';
import { onEvent, run } from '../../../lib/ani';
import { useCommandMutation, useCommandQuery } from '../../../lib/query';
import { SettingRow } from '../SettingRow';

export const section: SectionMeta = { id: 'backups', title: 'Backups', order: 800, group: 'data' };

const fmt = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const KIND: Record<string, string> = { daily: 'Daily', manual: 'Manual', 'pre-restore': 'Before restore' };

/** SPEC §8: daily automatic backups (keep 14), Back up now, one-click restore (with a safety backup first). */
export default function BackupsSection() {
  const list = useCommandQuery('list_backups', {}, { entities: ['backups'] });
  const now = useCommandMutation('backup_now');
  const [confirm, setConfirm] = useState<{ id: string; created: string; tasks?: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => void list.refetch();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => onEvent('backups:changed', () => void list.refetch()), []);

  async function restore() {
    if (!confirm) return;
    setBusy(true);
    try {
      const r = await run('restore_backup', { id: confirm.id, confirm: true });
      toast(`Restored. A safety backup (${r.safety_backup_id}) was made first.`, 'success');
      setConfirm(null);
      refresh();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const rows = list.data?.backups ?? [];
  return (
    <div className="flex flex-col gap-2" data-testid="settings-section-backups">
      <SettingRow
        label="Automatic daily backup"
        hint={
          list.data?.last_backup_at
            ? `Last backup ${fmt(list.data.last_backup_at)}. The newest 14 are kept.`
            : 'No backup yet. One is made every day.'
        }
      >
        <Button
          size="sm"
          variant="secondary"
          className="h-10 @lg:h-8"
          data-testid="settings-backup-now"
          disabled={now.isPending}
          onClick={() =>
            now.mutate(
              {},
              {
                onSuccess: () => (toast('Backup saved', 'success'), refresh()),
                onError: (e) => toast(e.message, 'error'),
              },
            )
          }
        >
          {now.isPending ? 'Backing up…' : 'Back up now'}
        </Button>
      </SettingRow>
      {rows.length ? (
        <ul className="flex flex-col divide-y rounded-lg border bg-card text-sm">
          {rows.map((b) => (
            <li
              key={b.id}
              data-testid="settings-backup-row"
              data-id={b.id}
              className="flex items-center gap-3 px-4 py-2"
            >
              {/* narrow panels: date over counts, Restore on the right */}
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 @lg:flex-row @lg:items-center @lg:gap-3">
                <span className="@lg:flex-1">
                  {fmt(b.created_at)}{' '}
                  <span className="text-xs text-muted-foreground">· {KIND[b.kind] ?? b.kind}</span>
                </span>
                <span className="text-xs text-muted-foreground">
                  {b.counts.tasks ?? 0} tasks · {Math.round(b.db_size / 1024)} KB
                </span>
              </span>
              <Button
                size="xs"
                variant="ghost"
                className="h-10 @lg:h-6"
                data-testid="settings-backup-restore"
                onClick={() => setConfirm({ id: b.id, created: b.created_at, tasks: b.counts.tasks })}
              >
                Restore
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {confirm ? (
        <div
          role="alertdialog"
          data-testid="confirm-dialog"
          className="flex flex-col gap-2 rounded-lg border border-warning/40 bg-card px-4 py-3 text-sm"
        >
          <p>
            Restore the backup from {fmt(confirm.created)}? Everything after it is replaced (
            {confirm.tasks ?? 0} tasks in the backup). A safety backup of the current data is made first.
          </p>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="destructive"
              className="h-10 @lg:h-8"
              data-testid="confirm-dialog-ok"
              disabled={busy}
              onClick={() => void restore()}
            >
              {busy ? 'Restoring…' : 'Restore'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-10 @lg:h-8"
              data-testid="confirm-dialog-cancel"
              onClick={() => setConfirm(null)}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
