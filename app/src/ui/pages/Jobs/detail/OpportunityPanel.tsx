import { ArrowLeft } from 'lucide-react';
import { Button } from '../../../components/ui/button';
import { toast } from '../../../components/toast';
import { useCommandMutation } from '../../../lib/query';
import { useJobOpportunity } from '../../../hooks/jobs';
import { Empty, errorMessage, KV, Section, Unknown } from '../ui';

/** A saved opportunity without an application yet (chat "opportunity" cards link here). */
export function OpportunityPanel({
  id,
  onBack,
  onOpenApp,
}: {
  id: string;
  onBack: () => void;
  onOpenApp: (id: string) => void;
}) {
  const q = useJobOpportunity(id);
  const create = useCommandMutation('create_job_application');
  if (q.error) return <Empty>{q.error.message}</Empty>;
  if (!q.data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const { opportunity: o, application } = q.data;
  return (
    <div className="flex flex-col gap-4" data-testid="job-opportunity">
      <button
        type="button"
        onClick={onBack}
        className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> Applications
      </button>
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-xl font-semibold tracking-tight">
          {o.company} <span className="font-normal text-muted-foreground">— {o.role}</span>
        </h2>
        {application ? (
          <Button onClick={() => onOpenApp(application.id)}>Open application</Button>
        ) : (
          <Button
            data-testid="opportunity-start"
            onClick={() =>
              create.mutate(
                { opportunityId: o.id },
                { onSuccess: (a) => onOpenApp(a.id), onError: (e) => toast(errorMessage(e), 'error') },
              )
            }
          >
            Start application
          </Button>
        )}
      </div>
      <Section title="Opening">
        <dl className="grid grid-cols-3 gap-4 px-4 py-3">
          <KV k="Location">{o.location ?? <Unknown />}</KV>
          <KV k="Eligibility">{o.locationEligibility === 'unknown' ? <Unknown /> : o.locationEligibility}</KV>
          <KV k="Status">{o.status}</KV>
        </dl>
        {o.fitNotes ? <p className="px-4 pb-3 text-[13px] whitespace-pre-wrap">{o.fitNotes}</p> : null}
      </Section>
    </div>
  );
}
