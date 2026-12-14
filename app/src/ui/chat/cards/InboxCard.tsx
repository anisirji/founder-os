import { useMemo } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { ExtractionCard } from '../../components/inbox/ExtractionCard';
import { StatusChip } from '../../components/inbox/StatusChip';
import { toast } from '../../components/toast';
import { useAcceptExtraction, useInboxItem, useRejectExtraction } from '../../hooks/inbox';
import { useProjectRefs } from '../../hooks/sessions';
import { toExtractionVM } from '../../pages/Inbox/mappers';
import type { AniError } from '../../lib/ani';

const fail = (e: AniError) => toast(e.message, 'error');

/** An Inbox capture made from the chat: live status and its extraction cards (Accept / Edit / Reject). */
export function InboxCard({ itemId, onOpen }: { itemId: string; onOpen: (path: string) => void }) {
  const q = useInboxItem(itemId);
  const projects = useProjectRefs();
  const accept = useAcceptExtraction();
  const reject = useRejectExtraction();
  const xs = useMemo(() => (q.data?.extractions ?? []).map(toExtractionVM), [q.data]);
  const item = q.data?.item;
  if (!item) return null;
  return (
    <div data-testid="chat-inbox-card" data-state={item.status} className="flex w-full flex-col gap-2">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <StatusChip status={item.status} />
        <span className="min-w-0 truncate">
          {item.originalName ?? item.rawText?.split('\n')[0] ?? 'Capture'}
        </span>
        <button
          type="button"
          onClick={() => onOpen(`/inbox?item=${item.id}`)}
          className="ml-auto inline-flex items-center gap-1 hover:text-foreground"
        >
          Inbox <ArrowUpRight className="size-3" />
        </button>
      </div>
      {item.status === 'needs_key' && item.error ? (
        <p className="text-xs text-warning">{item.error}</p>
      ) : null}
      {xs.map((x) => (
        <ExtractionCard
          key={x.id}
          extraction={x}
          projects={projects}
          onAccept={(id) => accept.mutate({ id }, { onError: fail })}
          onReject={(id) => reject.mutate({ id }, { onError: fail })}
          onEdit={(id, edit) =>
            accept.mutate(
              {
                id,
                edits: {
                  title: edit.title,
                  projectId: edit.projectId,
                  ...(edit.estimateMin !== undefined ? { estimateMin: edit.estimateMin } : {}),
                },
              },
              { onError: fail },
            )
          }
        />
      ))}
    </div>
  );
}
