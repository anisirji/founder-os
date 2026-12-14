import { useEffect, useRef, useState } from 'react';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { run } from '../../../lib/ani';

/**
 * In-app PDF viewer (DECISIONS §30: the rendered résumé exactly as an employer gets it). The bytes come from
 * `get_job_document_file`; pdf.js draws each page into a canvas (no plugins, no file:// access, links inert).
 * Give it a `key` per document version so a new file starts from a clean "loading" state.
 */
export function PdfViewer({
  documentId,
  version,
  which = 'rendered',
}: {
  documentId: string;
  version: string;
  which?: 'rendered' | 'original';
}) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<{
    status: 'loading' | 'ready' | 'error';
    pages: number;
    error?: string;
  }>({
    status: 'loading',
    pages: 0,
  });

  useEffect(() => {
    let alive = true;
    let destroy: (() => void) | null = null;
    void (async () => {
      try {
        const [file, pdfjs] = await Promise.all([
          run('get_job_document_file', { id: documentId, which }),
          import('pdfjs-dist'),
        ]);
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
        const task = pdfjs.getDocument({ data: file.data, useWasm: false });
        destroy = () => void task.destroy();
        const pdf = await task.promise;
        const el = host.current;
        if (!alive || !el) return;
        el.replaceChildren();
        const width = Math.max(320, el.clientWidth - 24);
        for (let n = 1; n <= pdf.numPages; n++) {
          const page = await pdf.getPage(n);
          const base = page.getViewport({ scale: 1 });
          const scale = width / base.width;
          const viewport = page.getViewport({ scale: scale * window.devicePixelRatio });
          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.style.width = `${Math.floor(viewport.width / window.devicePixelRatio)}px`;
          canvas.className = 'mx-auto rounded-sm bg-white shadow-card';
          canvas.dataset.page = String(n);
          canvas.setAttribute('aria-label', `Page ${n}`);
          el.appendChild(canvas);
          await page.render({ canvas, viewport }).promise;
          if (!alive) return;
        }
        setState({ status: 'ready', pages: pdf.numPages });
      } catch (e) {
        if (alive) setState({ status: 'error', pages: 0, error: e instanceof Error ? e.message : String(e) });
      }
    })();
    return () => {
      alive = false;
      destroy?.();
    };
  }, [documentId, version, which]);

  return (
    <div
      className="flex flex-col gap-2"
      data-testid="pdf-viewer"
      data-state={state.status}
      data-pages={state.pages}
    >
      {state.status === 'loading' ? <p className="text-xs text-muted-foreground">Rendering PDF…</p> : null}
      {state.status === 'error' ? (
        <p className="text-xs text-danger">Could not show the PDF: {state.error}</p>
      ) : null}
      <div
        ref={host}
        className="flex max-h-[640px] flex-col gap-3 overflow-auto rounded-lg bg-surface-3/60 p-3"
      />
    </div>
  );
}
