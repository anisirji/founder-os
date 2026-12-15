import { useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Bot, CircleDot, Link2, MailQuestion } from 'lucide-react';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { toast } from '../../../components/toast';
import { cn } from '../../../lib/utils';
import { useCommandMutation } from '../../../lib/query';
import type { JobApplicationFull, JobConversationRow, JobDocument, JobSubmission } from '../../../hooks/jobs';
import { RecordResultDialog } from '../dialogs/SubmissionDialogs';
import { dateLabel, dateTimeLabel, Empty, errorMessage, Section, UntrustedText, useTimezone } from '../ui';

type Evidence = { kind: string; ref: string; note?: string | null; at?: string | null };

export function EvidenceList({ items }: { items: Evidence[] }) {
  if (!items.length) return null;
  return (
    <ul className="mt-1 flex flex-col gap-0.5" data-testid="evidence">
      {items.map((e, i) => (
        <li
          key={i}
          className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-[11.5px] text-muted-foreground"
        >
          <span className="shrink-0 rounded bg-surface-3 px-1 text-[10.5px] text-foreground/80">
            {e.kind}
          </span>
          <span className="min-w-0 [overflow-wrap:anywhere] select-text">{e.ref}</span>
          {e.note ? <span className="text-faint-foreground">— {e.note}</span> : null}
        </li>
      ))}
    </ul>
  );
}

const SUB_TONE = {
  prepared: 'ai',
  attempting: 'warning',
  confirmed: 'success',
  unknown: 'warning',
  failed: 'danger',
} as const;

/** Submissions with the exact materials and answers sent (brief §3: "preserve exactly what was sent"). */
export function Submissions({
  submissions,
  documents,
  snapshots,
  onShowDoc,
}: {
  submissions: JobSubmission[];
  documents: JobDocument[];
  snapshots: JobApplicationFull['snapshots'];
  onShowDoc: (id: string) => void;
}) {
  const tz = useTimezone();
  const [recording, setRecording] = useState<JobSubmission | null>(null);
  const doc = (id: string | null) => documents.find((d) => d.id === id);
  return (
    <Section title="Submissions" count={submissions.length} testId="job-submissions">
      {!submissions.length ? (
        <Empty>
          Nothing prepared yet. “Prepare submission” saves the exact materials before anything is sent.
        </Empty>
      ) : (
        [...submissions].reverse().map((s) => {
          const r = doc(s.resumeDocumentId);
          const c = doc(s.coverLetterDocumentId);
          const jd = snapshots.find((x) => x.id === s.jdSnapshotId);
          return (
            <div
              key={s.id}
              className="flex flex-col gap-2 border-b border-border/50 px-4 py-3 last:border-b-0"
              data-testid="job-submission"
              data-state={s.status}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13.5px] font-medium">Attempt {s.attempt}</span>
                <Badge tone={SUB_TONE[s.status]}>{s.status}</Badge>
                <span className="text-xs text-muted-foreground">
                  {[
                    s.agentId ? `by ${s.agentId}` : null,
                    s.completedAt
                      ? `sent ${dateTimeLabel(s.completedAt, tz)}`
                      : s.attemptedAt
                        ? `started ${dateTimeLabel(s.attemptedAt, tz)}`
                        : `prepared ${dateTimeLabel(s.createdAt, tz)}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                {['prepared', 'attempting', 'unknown'].includes(s.status) ? (
                  <Button
                    size="xs"
                    variant="secondary"
                    className="ml-auto"
                    data-testid="submission-record"
                    onClick={() => setRecording(s)}
                  >
                    Record result
                  </Button>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-1.5 text-xs">
                {r ? (
                  <button type="button" onClick={() => onShowDoc(r.id)} className="hover:underline">
                    <Badge>
                      Résumé: {r.title} v{r.version}
                    </Badge>
                  </button>
                ) : null}
                {c ? (
                  <button type="button" onClick={() => onShowDoc(c.id)} className="hover:underline">
                    <Badge>Cover letter v{c.version}</Badge>
                  </button>
                ) : null}
                {s.profileVersion !== null ? <Badge>Profile v{s.profileVersion}</Badge> : null}
                {jd ? (
                  <Badge>JD of {dateLabel(jd.capturedAt, tz)}</Badge>
                ) : (
                  <Badge tone="warning">No JD saved</Badge>
                )}
              </div>
              {s.answers.length ? (
                <dl
                  className="flex flex-col gap-1.5 rounded-lg border bg-surface-2/40 px-3 py-2"
                  data-testid="submission-answers"
                >
                  {s.answers.map((a, i) => (
                    <div
                      key={i}
                      className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-3 text-[12.5px]"
                    >
                      <dt className="text-muted-foreground">{a.question}</dt>
                      <dd className="whitespace-pre-wrap text-foreground select-text">{a.answer}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="text-xs text-faint-foreground">No form answers.</p>
              )}
              {s.confirmation ? (
                <p className="text-xs">
                  <span className="text-muted-foreground">Confirmation: </span>
                  <span className="select-text">{s.confirmation}</span>
                </p>
              ) : null}
              {s.note ? <p className="text-xs text-muted-foreground">{s.note}</p> : null}
              <EvidenceList items={s.evidence} />
            </div>
          );
        })
      )}
      <RecordResultDialog sub={recording} onClose={() => setRecording(null)} />
    </Section>
  );
}

/** Conversations + messages; unresolved threads that may belong here are highlighted with "Link". */
export function Conversations({
  applicationId,
  linked,
  candidates,
}: {
  applicationId: string;
  linked: JobApplicationFull['conversations'];
  candidates: JobConversationRow[];
}) {
  const tz = useTimezone();
  const link = useCommandMutation('link_job_conversation');
  return (
    <Section title="Conversations" count={linked.length} testId="job-conversations">
      {candidates.map((c) => (
        <div
          key={c.id}
          data-testid="job-conversation-unresolved"
          data-id={c.id}
          className="flex items-start gap-3 border-b border-warning/30 bg-warning/6 px-4 py-3"
        >
          <MailQuestion className="mt-0.5 size-4 shrink-0 text-warning" />
          <div className="min-w-0 flex-1">
            <p className="text-[13.5px] font-medium">{c.subject ?? c.summary ?? 'Message'}</p>
            <p className="text-xs text-muted-foreground">
              Unresolved: could be about this application or another one ({c.sourceSystem}
              {c.lastMessageAt ? `, ${dateLabel(c.lastMessageAt, tz)}` : ''}).
            </p>
          </div>
          <Button
            size="xs"
            variant="secondary"
            data-testid="conversation-link"
            onClick={() =>
              link.mutate(
                { conversationId: c.id, applicationId },
                {
                  onSuccess: () => toast('Linked to this application', 'success'),
                  onError: (e) => toast(errorMessage(e), 'error'),
                },
              )
            }
          >
            <Link2 /> Link to application
          </Button>
        </div>
      ))}
      {!linked.length && !candidates.length ? <Empty>No emails or recruiter messages yet.</Empty> : null}
      {linked.map(({ conversation: c, messages }) => (
        <div
          key={c.id}
          className="flex flex-col gap-2 border-b border-border/50 px-4 py-3 last:border-b-0"
          data-testid="job-conversation"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13.5px] font-medium">{c.subject ?? 'Conversation'}</span>
            <Badge>{c.sourceSystem}</Badge>
            {c.awaiting === 'us' ? (
              <Badge tone="warning">
                Reply due{c.replyDueAt ? ` ${dateTimeLabel(c.replyDueAt, tz)}` : ''}
              </Badge>
            ) : c.awaiting === 'them' ? (
              <Badge tone="info">Waiting for them</Badge>
            ) : null}
            {c.participants.length ? (
              <span className="text-xs text-muted-foreground">{c.participants.join(', ')}</span>
            ) : null}
          </div>
          {c.summary ? <p className="text-xs text-muted-foreground">{c.summary}</p> : null}
          <ol className="flex flex-col gap-2">
            {messages.map((m) => (
              <li
                key={m.id}
                data-testid="job-message"
                className={cn(
                  'flex flex-col gap-1 rounded-lg border px-3 py-2',
                  m.direction === 'out' ? 'ml-8 bg-surface-2/50' : 'mr-8 bg-card',
                )}
              >
                <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                  {m.direction === 'out' ? (
                    <ArrowUpRight className="size-3 text-info" />
                  ) : (
                    <ArrowDownLeft className="size-3 text-success" />
                  )}
                  <span className="font-medium text-foreground/90">
                    {m.direction === 'out' ? 'You' : (m.fromAddress ?? 'Them')}
                  </span>
                  {m.sentAt ? <span>· {dateTimeLabel(m.sentAt, tz)}</span> : null}
                  {m.direction === 'out' && m.status !== 'sent' ? (
                    <Badge tone={m.status === 'unknown' ? 'warning' : 'neutral'}>{m.status}</Badge>
                  ) : null}
                  {m.agentId ? <span>· {m.agentId}</span> : null}
                </div>
                <p className="text-[13px]">{m.summary}</p>
                {m.excerpt ? <UntrustedText text={m.excerpt} maxHeight="max-h-40" /> : null}
                {m.questions.length || m.deadlines.length || m.promises.length ? (
                  <ul className="flex flex-col gap-0.5 text-xs">
                    {m.questions.map((q) => (
                      <li key={q}>
                        <span className="text-warning">Question:</span> {q}
                      </li>
                    ))}
                    {m.deadlines.map((d) => (
                      <li key={d.what}>
                        <span className="text-warning">Deadline:</span> {d.what} ·{' '}
                        {dateTimeLabel(d.dueAt, tz)}
                      </li>
                    ))}
                    {m.promises.map((p) => (
                      <li key={p}>
                        <span className="text-muted-foreground">Promised:</span> {p}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ol>
        </div>
      ))}
    </Section>
  );
}

const OUTCOME_TONE = {
  attempted: 'neutral',
  succeeded: 'success',
  failed: 'danger',
  uncertain: 'warning',
  info: 'neutral',
} as const;

/** Activity + handoff timeline with evidence and resume points. */
export function Activity({ items }: { items: JobApplicationFull['activity'] }) {
  const tz = useTimezone();
  const resolve = useCommandMutation('resolve_job_activity');
  return (
    <Section title="Activity and handoffs" count={items.length} testId="job-activity">
      {!items.length ? (
        <Empty>No activity yet.</Empty>
      ) : (
        <ol className="flex flex-col px-4 py-2">
          {items.map((a) => {
            const open =
              !a.resolvedAt && (a.kind === 'handoff' || a.kind === 'blocker' || a.outcome === 'uncertain');
            return (
              <li
                key={a.id}
                className="relative flex gap-3 pb-3 last:pb-1"
                data-testid="job-activity-item"
                data-kind={a.kind}
              >
                <span className="absolute top-5 bottom-0 left-[7px] w-px bg-border last:hidden" aria-hidden />
                {a.agentId ? (
                  <Bot className="relative mt-0.5 size-4 shrink-0 text-ai" />
                ) : (
                  <CircleDot className="relative mt-0.5 size-4 shrink-0 text-muted-foreground" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted-foreground">
                    <span>{dateTimeLabel(a.createdAt, tz)}</span>
                    <span>· {a.agentId ?? a.actor}</span>
                    <Badge tone={OUTCOME_TONE[a.outcome]}>
                      {a.kind === 'action' ? a.action.replace(/_/g, ' ') : a.kind}
                    </Badge>
                    {a.outcome !== 'info' && a.outcome !== 'succeeded' ? (
                      <Badge tone={OUTCOME_TONE[a.outcome]}>{a.outcome}</Badge>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-[13px]">{a.summary}</p>
                  {a.resumePoint && open ? (
                    <p className="mt-0.5 text-xs text-warning">Resume at: {a.resumePoint}</p>
                  ) : null}
                  {a.resolvedAt ? (
                    <p className="mt-0.5 text-[11.5px] text-faint-foreground">
                      Resolved {dateLabel(a.resolvedAt, tz)}
                      {a.resolution ? ` — ${a.resolution}` : ''}
                    </p>
                  ) : null}
                  <EvidenceList items={a.evidence} />
                  {open ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      className="mt-1 -ml-2"
                      onClick={() =>
                        resolve.mutate(
                          { id: a.id, resolution: 'Resolved by owner' },
                          { onError: (e) => toast(errorMessage(e), 'error') },
                        )
                      }
                    >
                      Mark resolved
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Section>
  );
}
