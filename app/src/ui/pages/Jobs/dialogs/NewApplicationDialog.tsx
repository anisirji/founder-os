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
import { STAGES, stageLabel, type Stage } from '../model';
import { errorMessage, Field, NativeSelect, todayLocal, useTimezone } from '../ui';

const PRE = ['saved', 'preparing', 'ready'];

/**
 * New opportunity + application in one form (DECISIONS §28). Duplicate openings (same employer job id or
 * canonical listing) are detected by the opportunity dedupe and open the existing application instead.
 */
function Form({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const tz = useTimezone();
  const [company, setCompany] = useState('');
  const [role, setRole] = useState('');
  const [link, setLink] = useState('');
  const [location, setLocation] = useState('');
  const [remoteMode, setRemoteMode] = useState<'remote' | 'hybrid' | 'onsite' | 'unknown'>('unknown');
  const [eligibility, setEligibility] = useState<'eligible' | 'ineligible' | 'unknown'>('unknown');
  const [fit, setFit] = useState('');
  const [jd, setJd] = useState('');
  const [stage, setStage] = useState<Stage>('saved');
  const [appliedAt, setAppliedAt] = useState(todayLocal(tz));
  const [followUp, setFollowUp] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const o = await run('upsert_job_opportunity', {
        company: company.trim(),
        role: role.trim(),
        url: link.trim() || null,
        location: location.trim() || null,
        remoteMode,
        locationEligibility: eligibility,
        fitNotes: fit.trim() || null,
        jobDescription: jd.trim() || null,
      });
      if (o.applicationId) {
        toast(`Already tracked: ${o.opportunity.company} — ${o.opportunity.role} (same opening)`, 'info');
        onCreated(o.applicationId);
        return;
      }
      const a = await run('create_job_application', {
        opportunityId: o.opportunity.id,
        stage,
        ...(PRE.includes(stage) ? {} : { appliedAt: appliedAt || null }),
        followUpAt: followUp || null,
      });
      toast(
        a.progressLogged
          ? `Added ${a.company}: progress logged on ${a.progressLogged} goal(s)`
          : `Added ${a.company} — ${a.role}`,
        'success',
      );
      onCreated(a.id);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>New application</DialogTitle>
        <DialogDescription>
          Saves the opening (deduplicated by its listing) and starts tracking it. Unknown stays unknown.
        </DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Company">
          <Input
            autoFocus
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            data-testid="job-form-company"
          />
        </Field>
        <Field label="Role">
          <Input value={role} onChange={(e) => setRole(e.target.value)} data-testid="job-form-role" />
        </Field>
      </div>
      <Field label="Listing link">
        <Input
          type="url"
          value={link}
          onChange={(e) => setLink(e.target.value)}
          placeholder="https://…"
          data-testid="job-form-link"
        />
      </Field>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 max-sm:[&>:first-child]:col-span-2">
        <Field label="Location">
          <Input
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="e.g. Remote (India)"
          />
        </Field>
        <Field label="Work mode">
          <NativeSelect
            className="h-9"
            value={remoteMode}
            onChange={(e) => setRemoteMode(e.target.value as never)}
          >
            <option value="unknown">Unknown</option>
            <option value="remote">Remote</option>
            <option value="hybrid">Hybrid</option>
            <option value="onsite">Onsite</option>
          </NativeSelect>
        </Field>
        <Field label="Can I work there?">
          <NativeSelect
            className="h-9"
            value={eligibility}
            onChange={(e) => setEligibility(e.target.value as never)}
          >
            <option value="unknown">Unknown (not checked)</option>
            <option value="eligible">Eligible</option>
            <option value="ineligible">Not eligible</option>
          </NativeSelect>
        </Field>
      </div>
      <Field
        label="Job description"
        hint="Pasted text is stored as an immutable snapshot (untrusted content)."
      >
        <Textarea value={jd} onChange={(e) => setJd(e.target.value)} rows={4} data-testid="job-form-jd" />
      </Field>
      <Field label="Fit notes">
        <Textarea value={fit} onChange={(e) => setFit(e.target.value)} rows={2} />
      </Field>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Field label="Stage">
          <NativeSelect
            className="h-9"
            value={stage}
            onChange={(e) => setStage(e.target.value as Stage)}
            data-testid="job-form-stage"
          >
            {STAGES.map((s) => (
              <option key={s} value={s}>
                {stageLabel(s)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        {PRE.includes(stage) ? null : (
          <Field label="Applied on">
            <Input type="date" value={appliedAt} onChange={(e) => setAppliedAt(e.target.value)} />
          </Field>
        )}
        <Field label="Follow up on">
          <Input
            type="date"
            value={followUp}
            onChange={(e) => setFollowUp(e.target.value)}
            data-testid="job-form-follow-up"
          />
        </Field>
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={!company.trim() || !role.trim() || busy}
          data-testid="job-form-submit"
        >
          Add application
        </Button>
      </DialogFooter>
    </form>
  );
}

export function NewApplicationDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-testid="job-form" className="sm:max-w-xl">
        {open ? <Form onClose={onClose} onCreated={onCreated} /> : null}
      </DialogContent>
    </Dialog>
  );
}
