import { useNavigate } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { cn } from '../../../lib/utils';
import { toast } from '../../../components/toast';
import { useSyncStatus } from '../../../hooks/calendar';
import { run } from '../../../lib/ani';
import { goToSetting } from '../../Settings/goTo';

const TONE: Record<string, string> = {
  ok: 'text-muted-foreground',
  muted: 'text-muted-foreground',
  warn: 'text-warning',
  error: 'text-danger',
};

/** Google Calendar chip for the Timeline header: "Synced 2m ago" / "Offline" / "Error — Reconnect" (SPEC §10.3). */
export function SyncChip() {
  const { data } = useSyncStatus();
  const navigate = useNavigate();
  if (!data || data.state === 'not_configured') return null;
  const chipState =
    data.state === 'synced' || data.state === 'never'
      ? 'synced'
      : data.state === 'offline'
        ? 'offline'
        : 'error';
  const onClick = async () => {
    if (data.action === 'reconnect' || data.action === 'connect')
      return goToSetting(navigate, 'google-calendar');
    try {
      await run('calendar_action', { action: 'sync_now' });
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  return (
    <button
      type="button"
      data-testid="sync-chip"
      data-state={data.state === 'disconnected' ? 'error' : chipState}
      onClick={() => void onClick()}
      title={data.message ?? 'Google Calendar'}
      className={cn(
        'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs hover:bg-accent',
        TONE[data.tone],
      )}
    >
      <RefreshCw className={cn('size-3', data.syncing && 'animate-spin')} />
      {data.label}
    </button>
  );
}
