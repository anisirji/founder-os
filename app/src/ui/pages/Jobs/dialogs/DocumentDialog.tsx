import { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../components/ui/dialog';
import { Button } from '../../../components/ui/button';
import { Input, Textarea } from '../../../components/ui/input';
import { toast } from '../../../components/toast';
import { run } from '../../../lib/ani';
import type { JobDocument } from '../../../hooks/jobs';
import { errorMessage, Field, NativeSelect } from '../ui';

export type DocumentDialogState =
  | { mode: 'create'; applicationId: string; kind?: 'resume' | 'cover_letter' | 'other' }
  | { mode: 'version'; doc: JobDocument };

/**
 * Markdown résumé / cover letter (DECISIONS §30): create one for an application, or save a NEW version of an
 * existing one (a frozen, sent copy never changes).
 */
function Form({
  state,
  onClose,
  onSaved,
}: {
  state: DocumentDialogState;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const base = state.mode === 'version' ? state.doc : null;
  const [kind, setKind] = useState<'resume' | 'cover_letter' | 'other'>(
    base?.kind ?? (state.mode === 'create' ? (state.kind ?? 'resume') : 'resume'),
  );
  const [title, setTitle] = useState(base?.title ?? '');
  const [markdown, setMarkdown] = useState(base?.markdown ?? '');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (state.mode === 'create') {
        const d = await run('create_job_document', {
          kind,
          title: title.trim(),
          markdown,
          applicationId: state.applicationId,
        });
        toast(`Saved ${d.title} (v${d.version})`, 'success');
        onSaved(d.id);
      } else {
        const r = await run('update_job_document', {
          id: state.doc.id,
          title: title.trim(),
          markdown,
          newVersion: true,
        });
        toast(`Saved ${r.document.title} v${r.document.version}`, 'success');
        onSaved(r.document.id);
      }
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>
          {state.mode === 'create' ? 'New document' : `New version of ${state.doc.title}`}
        </DialogTitle>
        <DialogDescription>
          {state.mode === 'create'
            ? 'Markdown, tailored from your verified profile. Render it to PDF afterwards.'
            : `Saves version ${state.doc.version + 1}. Version ${state.doc.version} stays exactly as it is.`}
        </DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-[1fr_10rem] gap-3">
        <Field label="Title">
          <Input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            data-testid="doc-form-title"
            placeholder="e.g. Alex — Backend (Acme)"
          />
        </Field>
        <Field label="Kind">
          <NativeSelect
            className="h-9"
            value={kind}
            disabled={state.mode === 'version'}
            onChange={(e) => setKind(e.target.value as typeof kind)}
            data-testid="doc-form-kind"
          >
            <option value="resume">Résumé</option>
            <option value="cover_letter">Cover letter</option>
            <option value="other">Other</option>
          </NativeSelect>
        </Field>
      </div>
      <Field label="Markdown">
        <Textarea
          value={markdown}
          onChange={(e) => setMarkdown(e.target.value)}
          rows={14}
          className="font-mono text-[12.5px]"
          data-testid="doc-form-markdown"
        />
      </Field>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={!title.trim() || !markdown.trim() || busy}
          data-testid="doc-form-submit"
        >
          {state.mode === 'create' ? 'Save document' : 'Save new version'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function DocumentDialog({
  state,
  onClose,
  onSaved,
}: {
  state: DocumentDialogState | null;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-testid="doc-form" className="sm:max-w-2xl">
        {state ? <Form state={state} onClose={onClose} onSaved={onSaved} /> : null}
      </DialogContent>
    </Dialog>
  );
}
