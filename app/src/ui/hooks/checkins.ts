import { useCommandMutation, useCommandQuery } from '../lib/query';
import { TRACKING_ENTITIES } from './sessions';

export function usePendingCheckin() {
  return useCommandQuery('get_pending_checkin', {}, { entities: TRACKING_ENTITIES, refetchInterval: 60_000 });
}

export const useRecordCheckin = () => useCommandMutation('record_checkin');
export const useSkipCheckin = () => useCommandMutation('skip_checkin');
