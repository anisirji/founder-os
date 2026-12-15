import { useState } from 'react';
import { ArrowLeft, Bot, Copy, HelpCircle, Pencil, Send, Trash2 } from 'lucide-react';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { toast } from '../../../components/toast';
import { useCommandMutation } from '../../../lib/query';
import {
  useJobApplication,
  useJobConversations,
  useUpdateApplication,
  type JobApplicationFull,
} from '../../../hooks/jobs';
import { EditApplicationDialog } from '../dialogs/EditApplicationDialog';
import { PrepareSubmissionDialog } from '../dialogs/SubmissionDialogs';
import { stageLabel } from '../model';
import {
  dateLabel,
  dateTimeLabel,
  Empty,
  errorMessage,
  KV,
  NativeSelect,
  Section,
  StageSelect,
  Unknown,
  UntrustedText,
  useTimezone,
} from '../ui';
import { Documents } from './Documents';
import { Activity, Conversations, EvidenceList, Submissions } from './Records';

const SUBMISSION_LABEL: Record<string, { label: string; tone: 'neutral' | 'warning' | 'success' | 'info' }> =
  {
    none: { label: 'Not submitted', tone: 'neutral' },
    in_progress: { label: 'Submitting…', tone: 'warning' },
    submitted: { label: 'Submitted', tone: 'success' },
    unknown: { label: 'Outcome unknown', tone: 'warning' },
  };

/** Digit grouping follows the currency's home convention for INR (lakh/crore), else the user's locale. */
function money(n: number | null | undefined, currency?: string | null) {
  return n == null ? null : new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : undefined).format(n);
}

function Facts({ data }: { data: JobApplicationFull }) {
  const o = data.opportunity;
  const tz = useTimezone();
  const [snap, setSnap] = useState(0);
  if (!o) return <Empty>No opportunity record (logged straight into the tracker).</Empty>;
  const comp = o.compensation;
  const range = comp
    ? [money(comp.min, comp.currency), money(comp.max, comp.currency)].filter(Boolean).join(' – ')
    : '';
  const jd = data.snapshots[snap];
  return (
    <>
      <Section title="Opening" testId="job-facts">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 px-4 py-3">
          <KV k="Location">{o.location ?? <Unknown />}</KV>
          <KV k="Work mode">{o.remoteMode === 'unknown' ? <Unknown /> : stageLabel(o.remoteMode)}</KV>
          <KV k="Location eligibility">
            {o.locationEligibility === 'unknown' ? (
              <Unknown>Unknown — not checked</Unknown>
            ) : (
              <Badge
                tone={o.locationEligibility === 'eligible' ? 'success' : 'danger'}
                data-testid="job-eligibility"
              >
                {o.locationEligibility === 'eligible' ? 'Eligible' : 'Not eligible'}
              </Badge>
            )}
            {o.eligibilityNote ? (
              <span className="block text-xs text-muted-foreground">{o.eligibilityNote}</span>
            ) : null}
          </KV>
          <KV k="Compensation">
            {comp && range ? (
              <span>
                {range} {comp.currency ?? ''} / {comp.period}
                <span className="block text-xs text-muted-foreground">
                  {comp.basis === 'unknown' ? 'fixed or total: unknown' : `${comp.basis} pay`}
                  {comp.note ? ` · ${comp.note}` : ''}
                </span>
              </span>
            ) : (
              <Unknown>Undisclosed / unknown</Unknown>
            )}
          </KV>
          <KV k="Type · seniority">
            {[o.employmentType, o.seniority, o.roleFamily].filter(Boolean).join(' · ') || '—'}
          </KV>
          <KV k="Found by">{o.foundBy ?? '—'}</KV>
        </dl>
        {o.links.length ? (
          <ul className="flex flex-col gap-1 border-t border-border/60 px-4 py-2.5">
            {o.links.map((l) => (
              <li key={l.url} className="flex items-center gap-2 text-xs">
                <span className="shrink-0 text-muted-foreground">{l.board ?? 'link'}</span>
                <span
                  className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-foreground/80 select-text"
                  title={l.url}
                >
                  {l.url}
                </span>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Copy link"
                  onClick={() => void navigator.clipboard?.writeText(l.url).then(() => toast('Link copied'))}
                >
                  <Copy />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="border-t border-border/60 px-4 py-3">
          <span className="text-[11px] font-medium uppercase tracking-wide text-faint-foreground">
            Fit notes
          </span>
          <p className="mt-1 whitespace-pre-wrap text-[13px]" data-testid="job-fit-notes">
            {o.fitNotes ?? <span className="text-faint-foreground">None yet.</span>}
          </p>
        </div>
      </Section>
      <Section
        title="Job description"
        testId="job-description"
        action={
          data.snapshots.length > 1 ? (
            <NativeSelect
              aria-label="Snapshot"
              value={String(snap)}
              onChange={(e) => setSnap(Number(e.target.value))}
              className="h-7 w-40 text-xs"
            >
              {data.snapshots.map((s, i) => (
                <option key={s.id} value={i}>
                  Captured {dateLabel(s.capturedAt, tz)}
                </option>
              ))}
            </NativeSelect>
          ) : null
        }
      >
        {jd ? (
          <div className="flex flex-col gap-1.5 px-4 py-3">
            <span className="text-xs text-muted-foreground">
              Snapshot of {dateTimeLabel(jd.capturedAt, tz)}
              {jd.sourceUrl ? ` · from ${jd.sourceUrl}` : ''}
            </span>
            <UntrustedText text={jd.content} testId="job-jd-text" />
          </div>
        ) : (
          <Empty>No job description saved.</Empty>
        )}
      </Section>
    </>
  );
}

function Header({ data, onBack }: { data: JobApplicationFull; onBack: () => void }) {
  const a = data.application;
  const tz = useTimezone();
  const update = useUpdateApplication();
  const remove = useCommandMutation('delete_job_application');
  const [editing, setEditing] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const sub = SUBMISSION_LABEL[a.submissionStatus] ?? SUBMISSION_LABEL.none!;
  const evidence = a.evidence;
  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        onClick={onBack}
        className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground pointer-coarse:-my-2 pointer-coarse:py-2 pointer-coarse:text-[13px]"
        data-testid="job-detail-back"
      >
        <ArrowLeft className="size-3.5" /> Applications
      </button>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 max-sm:basis-full">
          <h2 className="text-xl font-semibold tracking-tight max-sm:text-lg" data-testid="job-detail-title">
            {a.company} <span className="font-normal text-muted-foreground">— {a.role}</span>
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {a.appliedAt ? `Applied ${dateLabel(a.appliedAt, tz)} · ` : ''}
            Tracking since {dateLabel(a.createdAt, tz)}
          </p>
        </div>
        <StageSelect
          value={a.stage}
          label="Stage"
          onChange={(stage) =>
            update.mutate(
              { id: a.id, stage },
              {
                onSuccess: (r) => r.progressLogged && toast('Goal progress logged', 'success'),
                onError: (e) => toast(errorMessage(e), 'error'),
              },
            )
          }
          className="h-9 w-32 max-sm:min-w-0 max-sm:flex-1"
        />
        <Button variant="secondary" onClick={() => setEditing(true)} data-testid="job-edit">
          <Pencil /> Edit
        </Button>
        {a.submissionStatus === 'none' ? (
          <Button
            variant={data.submissions.some((x) => x.status === 'prepared') ? 'secondary' : 'default'}
            onClick={() => setPreparing(true)}
            data-testid="job-prepare"
          >
            <Send />{' '}
            {data.submissions.some((x) => x.status === 'prepared') ? 'Prepare again' : 'Prepare submission'}
          </Button>
        ) : null}
        <Button
          size="icon"
          variant="ghost"
          aria-label="Delete application"
          onClick={() =>
            remove.mutate(
              { id: a.id },
              {
                onSuccess: () => {
                  toast(`Deleted ${a.company} (⌘Z to undo)`);
                  onBack();
                },
                onError: (e) => toast(errorMessage(e), 'error'),
              },
            )
          }
        >
          <Trash2 />
        </Button>
      </div>
      {/* the five fields every active application keeps (brief §2) */}
      <dl
        className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border bg-card px-4 py-3 sm:gap-x-6 md:grid-cols-5"
        data-testid="job-five-fields"
      >
        <KV k="Status">
          <span className="flex flex-wrap items-center gap-1.5">
            {stageLabel(a.stage)}{' '}
            <Badge tone={sub.tone} data-testid="job-submission-status">
              {sub.label}
            </Badge>
          </span>
        </KV>
        <KV k="Last event">
          <span className="line-clamp-3" title={a.lastEvent ?? ''}>
            {a.lastEvent ?? '—'}
          </span>
          {a.lastEventAt ? (
            <span className="block text-xs text-muted-foreground">{dateTimeLabel(a.lastEventAt, tz)}</span>
          ) : null}
        </KV>
        <KV k="Next action">
          <span data-testid="job-next-action">{a.nextAction ?? '—'}</span>
        </KV>
        <KV k="Due">{a.nextActionDueAt ? dateTimeLabel(a.nextActionDueAt, tz) : '—'}</KV>
        <KV k="Evidence">
          {evidence.length ? (
            <EvidenceList items={evidence.slice(-2)} />
          ) : (
            <span className="text-faint-foreground">none</span>
          )}
        </KV>
      </dl>
      {a.notes ? <p className="text-[13px] text-muted-foreground">{a.notes}</p> : null}
      <EditApplicationDialog job={editing ? a : null} onClose={() => setEditing(false)} />
      <PrepareSubmissionDialog
        applicationId={a.id}
        documents={data.documents}
        open={preparing}
        onClose={() => setPreparing(false)}
      />
    </div>
  );
}

/** "Open this application and show everything that has happened" (brief §7). */
export function ApplicationDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const q = useJobApplication(id);
  const unresolved = useJobConversations({ status: 'unresolved' });
  const [doc, setDoc] = useState<string | null>(null);
  const tz = useTimezone();
  if (q.error) return <Empty>{q.error.message}</Empty>;
  if (!q.data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const d = q.data;
  const candidates = (unresolved.data ?? []).filter((c) => c.candidateApplicationIds.includes(id));
  return (
    <div className="flex flex-col gap-4" data-testid="job-detail" data-id={id}>
      <Header data={d} onBack={onBack} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <Documents
            applicationId={id}
            documents={d.documents}
            submissions={d.submissions}
            selected={doc}
            onSelect={setDoc}
          />
          <Submissions
            submissions={d.submissions}
            documents={d.documents}
            snapshots={d.snapshots}
            onShowDoc={setDoc}
          />
          <Conversations applicationId={id} linked={d.conversations} candidates={candidates} />
          <Activity items={d.activity} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Facts data={d} />
          {d.questions.some((x) => x.status === 'open') || d.needsYou.length ? (
            <Section title="Needs you here" tone="attention" testId="job-detail-needs">
              {d.needsYou.map((n) => (
                <div key={n.id} className="border-b border-border/50 px-4 py-2.5 text-[13px] last:border-b-0">
                  {n.title}
                  {n.resumePoint ? (
                    <span className="block text-xs text-muted-foreground">Resume at: {n.resumePoint}</span>
                  ) : null}
                </div>
              ))}
              {d.questions
                .filter((x) => x.status === 'open')
                .map((x) => (
                  <div
                    key={x.id}
                    className="flex gap-2 border-b border-border/50 px-4 py-2.5 text-[13px] last:border-b-0"
                  >
                    <HelpCircle className="mt-0.5 size-3.5 shrink-0 text-warning" /> {x.question}
                  </div>
                ))}
            </Section>
          ) : null}
          <Section title="Agent claims" count={d.claims.length} testId="job-detail-claims">
            {d.claims.length ? (
              d.claims.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center gap-2 border-b border-border/50 px-4 py-2.5 text-[13px] last:border-b-0"
                >
                  <Bot className="size-3.5 text-ai" />
                  <span className="font-medium">{c.agentId}</span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {c.purpose ?? c.resource}
                  </span>
                  <span className="text-[11px] text-faint-foreground">
                    until {dateTimeLabel(c.expiresAt, tz)}
                  </span>
                </div>
              ))
            ) : (
              <Empty>No agent is working on this right now.</Empty>
            )}
          </Section>
        </div>
      </div>
    </div>
  );
}
