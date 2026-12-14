import { useInboxList } from '../../hooks/inbox';
import { attentionCount } from './mappers';

/** Inbox count in the top nav: items that are new, ready to review, failed or waiting for a key. */
export function useNavBadge(): number | null {
  const q = useInboxList();
  const n = q.data ? attentionCount(q.data) : 0;
  return n > 0 ? n : null;
}
