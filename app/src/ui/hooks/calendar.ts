import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { onEvent } from '../lib/ani';
import { commandKey, useCommandQuery } from '../lib/query';

/** Google Calendar sync chip state; refreshes on `calendar:status` events and every minute ("Synced 3m ago"). */
export function useSyncStatus() {
  const qc = useQueryClient();
  useEffect(
    () =>
      onEvent('calendar:status', (s) => {
        qc.setQueryData(commandKey('get_sync_status', {}), s);
      }),
    [qc],
  );
  return useCommandQuery(
    'get_sync_status',
    {},
    { entities: ['preferences', 'secrets'], refetchInterval: 60_000 },
  );
}
