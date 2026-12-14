import { useJobBriefing } from '../../hooks/jobs';

/** Jobs nav badge: Needs You items + replies due (DECISIONS §28). */
export function useNavBadge(): number | null {
  const b = useJobBriefing();
  const n = (b.data?.needsYou.length ?? 0) + (b.data?.repliesDue.length ?? 0);
  return n || null;
}
