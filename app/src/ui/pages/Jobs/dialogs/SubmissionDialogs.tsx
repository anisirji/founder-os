import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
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
import { useCommandMutation } from '../../../lib/query';
import { useJobAnswers, type JobDocument, type JobSubmission } from '../../../hooks/jobs';
import { errorMessage, Field, NativeSelect } from '../ui';

interface Answer {
  question: string;
  answer: string;
  answerId?: string | null;
}

/**
 * "Save before submitting" (brief §4C): freezes the résumé, cover letter, JD snapshot, profile version and the exact
 * answers. The application becomes Ready.
 */
function PrepareForm({
  applicationId,
  documents,
  onClose,
}: {
  applicationId: string;
  documents: JobDocument[];
  onClose: () => void;
}) {
  const prepare = useCommandMutation('prepare_job_submission');
  const bank = useJobAnswers();
  const latest = (kind: string) => {
    const byLineage = new Map<string, JobDocument>();
    for (const d of documents.filter((x) => x.kind === kind))
      if (!byLineage.has(d.lineageId) || byLineage.get(d.lineageId)!.version < d.version)
        byLineage.set(d.lineageId, d);
    return [...byLineage.values()];
  };
  const resumes = latest('resume');
  const covers = latest('cover_letter');
  const [resumeId, setResumeId] = useState(resumes[0]?.id ?? '');
  const [coverId, setCoverId] = useState('');
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [note, setNote] = useState('');
  const setAnswer = (i: number, patch: Partial<Answer>) =>
    setAnswers((xs) => xs.map((a, j) => (j === i ? { ...a, ...patch } : a)));

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        prepare.mutate(
          {
            applicationId,
            materials: {
              resumeDocumentId: resumeId,
              coverLetterDocumentId: coverId || null,
              answers: answers.filter((a) => a.question.trim()),
            },
            note: note || null,
          },
          {
            onSuccess: () => {
              toast('Materials saved and frozen: ready to submit', 'success');
              onClose();
            },
            onError: (err) => toast(errorMessage(err), 'error'),
          },
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>Prepare submission</DialogTitle>
        <DialogDescription>
          Freezes exactly what will be sent. Later edits create new versions; this copy never changes.
        </DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Résumé">
          <NativeSelect
            className="h-9"
            value={resumeId}
            onChange={(e) => setResumeId(e.target.value)}
            data-testid="prepare-resume"
          >
            {resumes.length ? null : <option value="">No résumé yet</option>}
            {resumes.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title} · v{d.version}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Cover letter">
          <NativeSelect className="h-9" value={coverId} onChange={(e) => setCoverId(e.target.value)}>
            <option value="">None</option>
            {covers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title} · v{d.version}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">Application answers (exact text)</span>
          <div className="flex gap-2">
            {bank.data?.length ? (
              <NativeSelect
                aria-label="Add from the answer bank"
                value=""
                className="w-52"
                onChange={(e) => {
                  const a = bank.data?.find((x) => x.id === e.target.value);
                  if (a)
                    setAnswers((xs) => [...xs, { question: a.question, answer: a.answer, answerId: a.id }]);
                }}
              >
                <option value="">Add from answer bank…</option>
                {bank.data.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.question}
                  </option>
                ))}
              </NativeSelect>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setAnswers((xs) => [...xs, { question: '', answer: '' }])}
            >
              <Plus /> Answer
            </Button>
          </div>
        </div>
        {answers.map((a, i) => (
          <div key={i} className="grid grid-cols-[1fr_1.3fr_auto] gap-2">
            <Input
              value={a.question}
              placeholder="Question"
              onChange={(e) => setAnswer(i, { question: e.target.value, answerId: null })}
            />
            <Input
              value={a.answer}
              placeholder="Answer"
              onChange={(e) => setAnswer(i, { answer: e.target.value, answerId: null })}
            />
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="Remove answer"
              onClick={() => setAnswers((xs) => xs.filter((_, j) => j !== i))}
            >
              <Trash2 />
            </Button>
          </div>
        ))}
      </div>
      <Field label="Note">
        <Input value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!resumeId || prepare.isPending} data-testid="prepare-submit">
          Save and freeze
        </Button>
      </DialogFooter>
    </form>
  );
}

export function PrepareSubmissionDialog({
  applicationId,
  documents,
  open,
  onClose,
}: {
  applicationId: string;
  documents: JobDocument[];
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-testid="prepare-form" className="sm:max-w-2xl">
        {open ? <PrepareForm applicationId={applicationId} documents={documents} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}

/** Owner records the outcome of a submission (e.g. "I submitted it myself", confirmation number). */
function ResultForm({ sub, onClose }: { sub: JobSubmission; onClose: () => void }) {
  const record = useCommandMutation('record_submission_result');
  const [outcome, setOutcome] = useState<'confirmed' | 'unknown' | 'failed'>('confirmed');
  const [confirmation, setConfirmation] = useState('');
  const [evidence, setEvidence] = useState('');
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        record.mutate(
          {
            submissionId: sub.id,
            outcome,
            confirmation: confirmation || null,
            evidence: evidence ? [{ kind: 'user_instruction', ref: evidence }] : undefined,
          },
          {
            onSuccess: (r) => {
              toast(
                r.progressLogged ? 'Recorded: goal progress logged' : `Recorded as ${outcome}`,
                'success',
              );
              onClose();
            },
            onError: (err) => toast(errorMessage(err), 'error'),
          },
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>Record submission result</DialogTitle>
        <DialogDescription>
          Mark it submitted only with a confirmation; if you are not sure, record “unknown”.
        </DialogDescription>
      </DialogHeader>
      <Field label="Outcome">
        <NativeSelect className="h-9" value={outcome} onChange={(e) => setOutcome(e.target.value as never)}>
          <option value="confirmed">Submitted (confirmed)</option>
          <option value="unknown">Outcome unknown</option>
          <option value="failed">Did not go through</option>
        </NativeSelect>
      </Field>
      <Field label="Confirmation">
        <Input
          value={confirmation}
          onChange={(e) => setConfirmation(e.target.value)}
          placeholder="e.g. Ref 4412 / confirmation email"
          data-testid="result-confirmation"
        />
      </Field>
      <Field label="Evidence" hint="Where the proof is (email subject, portal page, screenshot path…)">
        <Textarea value={evidence} onChange={(e) => setEvidence(e.target.value)} rows={2} />
      </Field>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={record.isPending} data-testid="result-submit">
          Save result
        </Button>
      </DialogFooter>
    </form>
  );
}

export function RecordResultDialog({ sub, onClose }: { sub: JobSubmission | null; onClose: () => void }) {
  return (
    <Dialog open={!!sub} onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-testid="result-form" className="sm:max-w-md">
        {sub ? <ResultForm sub={sub} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}
