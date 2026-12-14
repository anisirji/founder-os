import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CaptureBar } from '../../components/inbox/CaptureBar';
import { InboxList } from '../../components/inbox/InboxList';
import { InboxItemDetail } from '../../components/inbox/InboxItemDetail';
import { EmptyState, PageFrame } from '../../components/PagePlaceholder';
import { Button } from '../../components/ui/button';
import { toast } from '../../components/toast';
import { useProjects } from '../../hooks/projects';
import {
  captureFile,
  useAcceptAllExtractions,
  useAcceptExtraction,
  useAttachmentUrl,
  useCaptureText,
  useDismissInboxItem,
  useInboxItem,
  useInboxList,
  useProcessInboxItem,
  useRejectExtraction,
} from '../../hooks/inbox';
import { onEvent, run, type AniError } from '../../lib/ani';
import { toProjectRef } from '../../lib/projectRefs';
import type { ExtractionEdit } from '../../types';
import { toExtractionVM, toItemVM, toOriginal } from './mappers';

const fail = (e: unknown) => toast((e as AniError).message ?? 'Something went wrong', 'error');

/** Inbox (SPEC §12.3): capture bar, list with status chips, expanded item with extraction cards. */
export default function InboxPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [showDone, setShowDone] = useState(false);
  const list = useInboxList(showDone ? 'all' : 'open');
  const selectedId = params.get('item');
  const select = (id: string | null) =>
    setParams((p) => {
      const next = new URLSearchParams(p);
      if (id) next.set('item', id);
      else next.delete('item');
      return next;
    });
  const detail = useInboxItem(selectedId);
  const projects = useProjects();
  const projectRefs = useMemo(() => (projects.data ?? []).map(toProjectRef), [projects.data]);
  const [recording, setRecording] = useState(params.get('record') === '1');

  const captureText = useCaptureText();
  const processItem = useProcessInboxItem();
  const accept = useAcceptExtraction();
  const reject = useRejectExtraction();
  const acceptAll = useAcceptAllExtractions();
  const dismiss = useDismissInboxItem();

  const item = detail.data?.item;
  const needsUrl = !!item && (item.kind === 'audio' || item.kind === 'image');
  const url = useAttachmentUrl(item?.id ?? null, needsUrl);

  // Keep the selection valid when an item leaves the open list (e.g. it became done).
  useEffect(() => {
    if (selectedId && detail.error) select(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- select is stable enough (URL setter)
  }, [selectedId, detail.error]);

  // A voice dump saved from the hotkey lands as a new item; the list refreshes through db:changed.
  useEffect(
    () => onEvent('capture:voice', (v) => v.state === 'recording' && toast('Recording… ⌥⌘R to stop')),
    [],
  );

  const openSettings = () => {
    navigate('/settings');
    setTimeout(() => document.getElementById('settings-ai')?.scrollIntoView({ behavior: 'smooth' }), 60);
  };

  const onFiles = async (files: File[]) => {
    for (const f of files) {
      try {
        const out = await captureFile(f, 'drop');
        select(out.id);
      } catch (e) {
        fail(e);
      }
    }
  };

  const items = (list.data ?? []).map((r) => toItemVM(r));
  const doneCount = showDone ? items.filter((i) => i.status === 'done').length : 0;

  return (
    <PageFrame
      title="Inbox"
      action={
        <Button
          size="sm"
          variant="ghost"
          data-testid="inbox-show-done"
          onClick={() => setShowDone((v) => !v)}
        >
          {showDone ? 'Hide done' : 'Show done'}
        </Button>
      }
    >
      <CaptureBar
        recording={recording}
        onRecordingChange={setRecording}
        onSubmitText={(text) =>
          captureText.mutate({ text, source: 'inbox' }, { onSuccess: (o) => select(o.id), onError: fail })
        }
        onAddFiles={(files) => void onFiles(files)}
        onRecorded={(blob, sec) =>
          void blob
            .arrayBuffer()
            .then((buf) =>
              run('capture_audio', {
                data: new Uint8Array(buf),
                originalName: 'Voice note.webm',
                mime: blob.type || 'audio/webm',
                durationMs: Math.round(sec * 1000),
                source: 'inbox',
              }),
            )
            .then((o) => select(o.id))
            .catch(fail)
        }
      />

      {list.isSuccess && items.length === 0 ? (
        <EmptyState text="Nothing in the Inbox. Capture a thought above, or press ⌥⇧Space anywhere." />
      ) : (
        <div className="flex flex-col gap-4">
          <InboxList
            items={items}
            selectedId={selectedId}
            onSelect={(id) => select(id === selectedId ? null : id)}
            onProcess={(id) => processItem.mutate({ id }, { onError: fail })}
            onRetry={(id) => processItem.mutate({ id }, { onError: fail })}
            onOpenSettings={openSettings}
          />
          {showDone && doneCount > 0 ? (
            <p className="text-xs text-muted-foreground">{doneCount} done items shown.</p>
          ) : null}
        </div>
      )}

      {item && detail.data ? (
        <div className="flex flex-col gap-2">
          <InboxItemDetail
            item={toItemVM(item)}
            original={toOriginal(item, url)}
            extractions={detail.data.extractions.map(toExtractionVM)}
            projects={projectRefs}
            onAccept={(id) => accept.mutate({ id }, { onError: fail })}
            onReject={(id) => reject.mutate({ id }, { onError: fail })}
            onEdit={(id, edit: ExtractionEdit) =>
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
            onAcceptAll={() =>
              acceptAll.mutate(
                { inboxItemId: item.id },
                {
                  onSuccess: (r) =>
                    r.skipped.length
                      ? toast(
                          `${r.accepted.length} accepted, ${r.skipped.length} need a choice first`,
                          'info',
                        )
                      : toast(`${r.accepted.length} accepted`, 'success'),
                  onError: fail,
                },
              )
            }
            onReprocess={
              item.status === 'done'
                ? undefined
                : () => processItem.mutate({ id: item.id }, { onError: fail })
            }
          />
          {item.status !== 'done' ? (
            <div className="flex justify-end">
              <Button
                size="xs"
                variant="ghost"
                data-testid="inbox-item-dismiss"
                onClick={() => dismiss.mutate({ id: item.id }, { onError: fail })}
              >
                Mark done
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </PageFrame>
  );
}
