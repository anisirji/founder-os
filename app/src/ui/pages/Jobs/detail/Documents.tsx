import { useRef, useState } from 'react';
import { FileText, FileUp, Lock, Plus, Printer } from 'lucide-react';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { toast } from '../../../components/toast';
import { Markdown } from '../../../chat/Markdown';
import { run } from '../../../lib/ani';
import { cn } from '../../../lib/utils';
import type { JobDocument, JobSubmission } from '../../../hooks/jobs';
import { documentLineages, frozenState } from '../model';
import { DocumentDialog, type DocumentDialogState } from '../dialogs/DocumentDialog';
import { dateLabel, Empty, errorMessage, Section, Segmented, useTimezone } from '../ui';
import { PdfViewer } from './PdfViewer';

const KIND_LABEL: Record<string, string> = {
  resume: 'Résumé',
  cover_letter: 'Cover letter',
  other: 'Document',
};

/** Documents with versions: Markdown preview, rendered PDF, frozen badge, new version / upload (DECISIONS §30). */
export function Documents({
  applicationId,
  documents,
  submissions,
  selected,
  onSelect,
}: {
  applicationId: string;
  documents: JobDocument[];
  submissions: JobSubmission[];
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const tz = useTimezone();
  const lineages = documentLineages(documents);
  const current = documents.find((d) => d.id === selected) ?? lineages[0]?.versions[0] ?? null;
  const [tab, setTab] = useState<'preview' | 'pdf'>('preview');
  const [dialog, setDialog] = useState<DocumentDialogState | null>(null);
  const [rendering, setRendering] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const render = async (doc: JobDocument) => {
    setRendering(true);
    try {
      await run('render_resume_pdf', { documentId: doc.id, force: !!doc.renderedPdfPath && !doc.lockedAt });
      setTab('pdf');
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setRendering(false);
    }
  };
  const upload = async (f: File | undefined) => {
    if (!f) return;
    try {
      const doc = await run('upload_job_document', {
        kind: 'resume',
        title: f.name.replace(/\.(pdf|docx)$/i, ''),
        fileName: f.name,
        bytes: new Uint8Array(await f.arrayBuffer()),
        applicationId,
      });
      toast(`Uploaded ${doc.fileName}`, 'success');
      onSelect(doc.id);
      setTab('pdf');
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      if (file.current) file.current.value = '';
    }
  };

  const frozen = current ? frozenState(current, submissions) : null;
  const hasPdf = !!current && (current.format === 'pdf' || !!current.renderedPdfPath);
  const showTab = current?.format === 'pdf' ? 'pdf' : tab;

  return (
    <Section
      title="Documents"
      count={lineages.length}
      testId="job-documents"
      action={
        <div className="flex gap-1.5">
          <Button
            size="xs"
            variant="secondary"
            data-testid="doc-new"
            onClick={() => setDialog({ mode: 'create', applicationId })}
          >
            <Plus /> New
          </Button>
          <Button size="xs" variant="ghost" data-testid="doc-upload" onClick={() => file.current?.click()}>
            <FileUp /> Upload<span className="max-sm:hidden"> PDF/DOCX</span>
          </Button>
          <input
            ref={file}
            type="file"
            accept=".pdf,.docx,application/pdf"
            className="hidden"
            data-testid="doc-upload-input"
            onChange={(e) => void upload(e.target.files?.[0])}
          />
        </div>
      }
    >
      {!lineages.length ? (
        <Empty>No résumé or cover letter yet. Create a tailored Markdown résumé or upload one.</Empty>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-[13rem_minmax(0,1fr)]">
          <ul className="flex flex-col gap-2 border-border/60 p-2.5 max-sm:border-b sm:border-r">
            {lineages.map((l) => (
              <li key={l.lineageId} className="flex flex-col gap-0.5">
                <span className="flex items-center gap-1.5 px-1.5 text-[11px] font-medium uppercase tracking-wide text-faint-foreground">
                  <FileText className="size-3" /> {KIND_LABEL[l.kind] ?? l.kind}
                </span>
                {l.versions.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    data-testid="doc-version"
                    data-id={v.id}
                    data-locked={!!v.lockedAt}
                    onClick={() => onSelect(v.id)}
                    className={cn(
                      'flex items-center justify-between gap-2 rounded-md px-1.5 py-1 text-left text-[12.5px] text-muted-foreground hover:bg-surface-2 hover:text-foreground',
                      current?.id === v.id && 'bg-secondary text-foreground',
                    )}
                  >
                    <span className="truncate">
                      {v.title} <span className="text-faint-foreground">v{v.version}</span>
                    </span>
                    {v.lockedAt ? <Lock className="size-3 shrink-0 text-ai" aria-label="Frozen" /> : null}
                  </button>
                ))}
              </li>
            ))}
          </ul>
          {current ? (
            <div className="flex min-w-0 flex-col gap-3 p-3" data-testid="doc-detail" data-id={current.id}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13.5px] font-medium">
                  {current.title} <span className="text-muted-foreground">v{current.version}</span>
                </span>
                {frozen ? (
                  <Badge tone="ai" data-testid="doc-frozen" data-sent={frozen.sent}>
                    <Lock /> Frozen — {frozen.sent ? 'sent on' : 'saved for submission on'}{' '}
                    {dateLabel(frozen.at, tz)}
                  </Badge>
                ) : null}
                {current.profileVersion !== null ? <Badge>profile v{current.profileVersion}</Badge> : null}
                <div className="ml-auto flex gap-1.5">
                  {current.format === 'markdown' ? (
                    <>
                      {/* a frozen copy keeps its first PDF: no re-render */}
                      {!(current.lockedAt && current.renderedPdfPath) ? (
                        <Button
                          size="xs"
                          variant="secondary"
                          data-testid="doc-render"
                          disabled={rendering}
                          onClick={() => void render(current)}
                        >
                          <Printer /> {current.renderedPdfPath ? 'Re-render PDF' : 'Render PDF'}
                        </Button>
                      ) : null}
                      <Button
                        size="xs"
                        variant="ghost"
                        data-testid="doc-new-version"
                        onClick={() => setDialog({ mode: 'version', doc: current })}
                      >
                        New version
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>
              {current.format === 'markdown' ? (
                <Segmented
                  label="Document view"
                  value={showTab}
                  onChange={setTab}
                  testId="doc-tab"
                  options={[
                    { value: 'preview', label: 'Markdown' },
                    { value: 'pdf', label: 'PDF' },
                  ]}
                />
              ) : null}
              {showTab === 'preview' && current.markdown ? (
                <div
                  className="max-h-[520px] overflow-auto rounded-lg border bg-surface-2/40 px-4 py-3 text-[13.5px] leading-relaxed"
                  data-testid="doc-markdown"
                >
                  <Markdown text={current.markdown} />
                </div>
              ) : null}
              {showTab === 'pdf' ? (
                current.format === 'docx' ? (
                  <p className="text-[13px] text-muted-foreground">
                    Uploaded Word document: {current.fileName}. It is sent as is (no preview).
                  </p>
                ) : hasPdf ? (
                  <PdfViewer
                    key={`${current.id}-${current.renderedAt ?? ''}`}
                    documentId={current.id}
                    version={`${current.renderedAt ?? ''}${current.filePath ?? ''}`}
                    which={current.format === 'pdf' ? 'original' : 'rendered'}
                  />
                ) : (
                  <p className="text-[13px] text-muted-foreground">Not rendered yet. Use “Render PDF”.</p>
                )
              ) : null}
            </div>
          ) : null}
        </div>
      )}
      <DocumentDialog
        state={dialog}
        onClose={() => setDialog(null)}
        onSaved={(id) => {
          setDialog(null);
          onSelect(id);
          setTab('preview');
        }}
      />
    </Section>
  );
}
