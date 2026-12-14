import { useEffect, useState } from 'react';
import { run } from '../lib/ani';
import { useCommandMutation, useCommandQuery } from '../lib/query';

/** Inbox list (open items by default), refetched on inbox / extraction changes. */
export function useInboxList(filter: 'open' | 'all' = 'open') {
  return useCommandQuery('list_inbox', { filter }, { entities: ['inbox_items', 'extractions'] });
}

export function useInboxItem(id: string | null) {
  return useCommandQuery(
    'get_inbox_item',
    { id: id ?? '' },
    { entities: ['inbox_items', 'extractions'], enabled: !!id },
  );
}

export const useCaptureText = () => useCommandMutation('capture_text');
export const useProcessInboxItem = () => useCommandMutation('process_inbox_item');
export const useAcceptExtraction = () => useCommandMutation('accept_extraction');
export const useRejectExtraction = () => useCommandMutation('reject_extraction');
export const useAcceptAllExtractions = () => useCommandMutation('accept_all_extractions');
export const useDismissInboxItem = () => useCommandMutation('dismiss_inbox_item');

/** blob: URL for an inbox item's attachment (audio / image); revoked on change/unmount. */
export function useAttachmentUrl(id: string | null, enabled: boolean): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!id || !enabled) return;
    let alive = true;
    let made: string | null = null;
    run('get_inbox_attachment', { id })
      .then((a) => {
        if (!alive || !a.data) return;
        made = URL.createObjectURL(new Blob([a.data as Uint8Array<ArrayBuffer>], { type: a.mime }));
        setUrl(made);
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
      setUrl(null);
    };
  }, [id, enabled]);
  return url;
}

/** Store a dropped / pasted / picked file in the Inbox (bytes travel through window.ani.run). */
export async function captureFile(file: File, source: 'inbox' | 'drop' | 'paste' = 'inbox') {
  const data = new Uint8Array(await file.arrayBuffer());
  const base = { data, originalName: file.name, ...(file.type ? { mime: file.type } : {}), source };
  if (file.type.startsWith('audio/')) return run('capture_audio', base);
  if (file.type.startsWith('image/')) return run('capture_image', base);
  return run('capture_file', base);
}
