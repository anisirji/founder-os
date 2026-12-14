import { useState } from 'react';
import type { CommandOutput } from '@shared/commands';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../components/ui/dialog';
import { Button } from '../../../components/ui/button';
import { Input, Textarea } from '../../../components/ui/input';
import { Switch } from '../../../components/ui/switch';
import { toast } from '../../../components/toast';
import { useCreateLead, useUpdateLead } from '../../../hooks/goals';
import { errorMessage, localDateInput, useTimezone } from '../format';
import { Field, NativeSelect } from '../ui';
import { stageLabel } from '../format';

export type LeadRow = CommandOutput<'list_leads'>[number];
export const LEAD_KINDS = ['college', 'school', 'professional'] as const;
export const LEAD_STATUSES = ['new', 'contacted', 'interested', 'workshop', 'enrolled', 'lost'] as const;

function LeadFormDialogForm({
  open,
  lead,
  onClose,
}: {
  open: boolean;
  lead?: LeadRow | null;
  onClose: () => void;
}) {
  const tz = useTimezone();
  const create = useCreateLead();
  const update = useUpdateLead();
  const [name, setName] = useState(() => lead?.name ?? '');
  const [kind, setKind] = useState<LeadRow['kind']>(() => lead?.kind ?? 'college');
  const [contact, setContact] = useState(() => lead?.contact ?? '');
  const [need, setNeed] = useState(() => lead?.need ?? '');
  const [workshop, setWorkshop] = useState(() => lead?.workshopInterest ?? false);
  const [status, setStatus] = useState<LeadRow['status']>(() => lead?.status ?? 'new');
  const [followUp, setFollowUp] = useState(() => localDateInput(lead?.followUpAt, tz));
  const [notes, setNotes] = useState(() => lead?.notes ?? '');

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const fields = {
      name,
      kind,
      contact: contact || null,
      need: need || null,
      workshopInterest: workshop,
      status,
      notes: notes || null,
    };
    const onError = (err: unknown) => toast(errorMessage(err), 'error');
    if (lead) {
      const sameDay = localDateInput(lead.followUpAt, tz) === followUp;
      update.mutate(
        { id: lead.id, ...fields, ...(sameDay ? {} : { followUpAt: followUp || null }) },
        { onSuccess: () => onClose(), onError },
      );
    } else {
      create.mutate(
        { ...fields, followUpAt: followUp || null },
        {
          onSuccess: (r) => {
            toast(`Added lead ${r.name}`, 'success');
            onClose();
          },
          onError,
        },
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-testid="lead-form" className="sm:max-w-lg">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{lead ? 'Edit lead' : 'New lead'}</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-[minmax(0,1fr)_9rem] gap-3">
            <Field label="Name">
              <Input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                data-testid="lead-form-name"
              />
            </Field>
            <Field label="Type">
              <NativeSelect
                className="h-9"
                value={kind}
                onChange={(e) => setKind(e.target.value as LeadRow['kind'])}
                data-testid="lead-form-kind"
              >
                {LEAD_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {stageLabel(k)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Contact">
              <Input
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                placeholder="Phone or email"
              />
            </Field>
            <Field label="Status">
              <NativeSelect
                className="h-9"
                value={status}
                onChange={(e) => setStatus(e.target.value as LeadRow['status'])}
                data-testid="lead-form-status"
              >
                {LEAD_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {stageLabel(s)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <Field label="Need">
            <Input
              value={need}
              onChange={(e) => setNeed(e.target.value)}
              placeholder="What are they looking for?"
            />
          </Field>
          <div className="grid grid-cols-2 items-end gap-3">
            <Field label="Follow up on">
              <Input
                type="date"
                value={followUp}
                onChange={(e) => setFollowUp(e.target.value)}
                data-testid="lead-form-follow-up"
              />
            </Field>
            <label className="flex h-9 items-center gap-2 text-sm">
              <Switch
                checked={workshop}
                onCheckedChange={setWorkshop}
                aria-label="Interested in a workshop"
              />
              Workshop interest
            </label>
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
              disabled={!name.trim() || create.isPending || update.isPending}
              data-testid="lead-form-submit"
            >
              {lead ? 'Save' : 'Add lead'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function LeadFormDialog(props: Parameters<typeof LeadFormDialogForm>[0]) {
  return props.open ? <LeadFormDialogForm key={props.lead?.id ?? 'new'} {...props} /> : null;
}
