import { useEffect } from 'react';
import { onEvent } from '../../../lib/ani';

/** Refetch on `mcp:remote` (tunnel state, sign-in requests, OAuth clients change outside the command bus). */
export function useMcpRemoteEvents(refetch: () => void): void {
  useEffect(() => onEvent('mcp:remote', () => refetch()), [refetch]);
}
