import { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../components/ui/dialog';
import { Button } from '../../../components/ui/button';
import { Input, Textarea } from '../../../components/ui/input';
import { toast } from '../../../components/toast';
import { useUpdateApplication, type JobApplication } from '../../../hooks/jobs';
import { errorMessage, Field, localDateInput, useTimezone } from '../ui';

/** Local "YYYY-MM-DDTHH:mm" for <input type="datetime-local"> from a UTC instant in `tz`. */
export function localDateTime(iso: string | null | undefined, tz: string): string {
  if (!iso) return '';
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: tz,
    })
      .formatToParts(new Date(iso))
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/**
 * Edit an application's basics (the former Goals job-tracker form, DECISIONS §20): company, role, link, applied
 * date, follow-up date (keeps its follow-up task in sync), next action + due, notes.
 */
function Form({ job, onClose }: { job: JobApplication; onClose: () => void }) {
  const tz = useTimezone();
  const update = useUpdateApplication();
  const [company, setCompany] = useState(job.company);
  const [role, setRole] = useState(job.role);
  const [link, setLink] = useState(job.link ?? '');
  const [appliedAt, setAppliedAt] = useState(job.appliedAt ?? '');
  const [followUp, setFollowUp] = useState(localDateInput(job.followUpAt, tz));
  const [nextAction, setNextAction] = useState(job.nextAction ?? '');
  const [due, setDue] = useState(localDateTime(job.nextActionDueAt, tz));
  const [notes, setNotes] = useState(job.notes ?? '');

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const sameFollow = localDateInput(job.followUpAt, tz) === followUp;
    const sameDue = localDateTime(job.nextActionDueAt, tz) === due;
    update.mutate(
      {
        id: job.id,
        company,
        role,
        link: link || null,
        appliedAt: appliedAt || null,
        notes: notes || null,
        nextAction: nextAction || null,
        ...(sameFollow ? {} : { followUpAt: followUp || null }),
        // datetime-local is wall time on this Mac; the app's zone is normally the same
        ...(sameDue ? {} : { nextActionDueAt: due ? new Date(due).toISOString() : null }),
      },
      { onSuccess: () => onClose(), onError: (err) => toast(errorMessage(err), 'error') },
    );
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>Edit application</DialogTitle>
      </DialogHeader>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Company">
          <Input autoFocus value={company} onChange={(e) => setCompany(e.target.value)} />
        </Field>
        <Field label="Role">
          <Input value={role} onChange={(e) => setRole(e.target.value)} />
        </Field>
      </div>
      <Field label="Link">
        <Input type="url" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://…" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Applied">
          <Input type="date" value={appliedAt} onChange={(e) => setAppliedAt(e.target.value)} />
        </Field>
        <Field label="Follow up on">
          <Input
            type="date"
            value={followUp}
            onChange={(e) => setFollowUp(e.target.value)}
            data-testid="job-form-follow-up"
          />
        </Field>
      </div>
      <div className="grid grid-cols-[1fr_auto] gap-3">
        <Field label="Next action">
          <Input
            value={nextAction}
            onChange={(e) => setNextAction(e.target.value)}
            placeholder="e.g. Reply with notice period"
            data-testid="job-form-next-action"
          />
        </Field>
        <Field label="Due">
          <Input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
      </div>
      <Field label="Notes">
        <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
      </Field>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={!company.trim() || !role.trim() || update.isPending}
          data-testid="job-form-submit"
        >
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}

export function EditApplicationDialog({ job, onClose }: { job: JobApplication | null; onClose: () => void }) {
  return (
    <Dialog open={!!job} onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-testid="job-edit-form" className="sm:max-w-lg">
        {job ? <Form key={job.id} job={job} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}
