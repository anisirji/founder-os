import { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bot,
  CalendarClock,
  HelpCircle,
  KeyRound,
  Link2,
  MailQuestion,
  ShieldCheck,
  Send,
} from 'lucide-react';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { toast } from '../../../components/toast';
import { useCommandMutation } from '../../../lib/query';
import {
  useDecideApproval,
  useJobApplicationsList,
  useJobBriefing,
  type JobApplication,
  type NeedsYouItem,
} from '../../../hooks/jobs';
import { todayModel } from '../model';
import {
  dateLabel,
  dateTimeLabel,
  Empty,
  errorMessage,
  ListRow,
  NativeSelect,
  Section,
  StageBadge,
  useTimezone,
} from '../ui';

const KIND_ICON: Record<string, typeof HelpCircle> = {
  approval: ShieldCheck,
  verification: KeyRound,
  login: KeyRound,
  unmatched_message: MailQuestion,
  verify_submission: AlertTriangle,
  missing_answer: HelpCircle,
  missing_info: HelpCircle,
};

const onErr = (e: unknown) => toast(errorMessage(e), 'error');

function NeedsYouActions({ item, apps }: { item: NeedsYouItem; apps: JobApplication[] }) {
  const decide = useDecideApproval();
  const resolveQ = useCommandMutation('resolve_profile_question');
  const resolveN = useCommandMutation('resolve_job_needs_you');
  const link = useCommandMutation('link_job_conversation');
  const check = useCommandMutation('record_job_connection_check');
  const [answer, setAnswer] = useState('');
  const [target, setTarget] = useState('');
  switch (item.source) {
    case 'approval':
      return (
        <div className="flex gap-2">
          <Button
            size="sm"
            data-testid="needs-you-approve"
            disabled={decide.isPending}
            onClick={() =>
              decide.mutate(
                { id: item.id, decision: 'approve' },
                {
                  onSuccess: (r) =>
                    r.approval.status === 'approved'
                      ? toast('Approved and applied (⌘Z to undo)', 'success')
                      : toast(`Could not apply: ${r.approval.error ?? 'failed'}`, 'error'),
                  onError: onErr,
                },
              )
            }
          >
            Approve
          </Button>
          <Button
            size="sm"
            variant="ghost"
            data-testid="needs-you-reject"
            disabled={decide.isPending}
            onClick={() =>
              decide.mutate(
                { id: item.id, decision: 'reject' },
                { onSuccess: () => toast('Rejected'), onError: onErr },
              )
            }
          >
            Reject
          </Button>
        </div>
      );
    case 'question':
      return (
        <form
          className="flex w-full max-w-md gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!answer.trim()) return;
            resolveQ.mutate(
              { id: item.id, answer: answer.trim(), source: 'owner (Jobs Today)' },
              { onSuccess: () => toast('Saved to the answer bank', 'success'), onError: onErr },
            );
          }}
        >
          <Input
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            placeholder="Your answer"
            className="h-8"
            aria-label={`Answer: ${item.title}`}
            data-testid="needs-you-answer"
          />
          <Button size="sm" type="submit" disabled={!answer.trim()}>
            Save
          </Button>
        </form>
      );
    case 'explicit':
      return (
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="secondary"
            data-testid="needs-you-resolve"
            onClick={() =>
              resolveN.mutate(
                { id: item.id, status: 'resolved', resolution: 'Done by owner' },
                { onError: onErr },
              )
            }
          >
            Done
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => resolveN.mutate({ id: item.id, status: 'dismissed' }, { onError: onErr })}
          >
            Dismiss
          </Button>
        </div>
      );
    case 'conversation':
      return (
        <div className="flex gap-2">
          <NativeSelect
            aria-label="Link to application"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className="w-56"
          >
            <option value="">Link to application…</option>
            {apps.map((a) => (
              <option key={a.id} value={a.id}>
                {a.company} — {a.role}
              </option>
            ))}
          </NativeSelect>
          <Button
            size="sm"
            variant="secondary"
            disabled={!target}
            onClick={() =>
              link.mutate(
                { conversationId: item.id, applicationId: target },
                { onSuccess: () => toast('Linked', 'success'), onError: onErr },
              )
            }
          >
            <Link2 /> Link
          </Button>
        </div>
      );
    case 'connection':
      return (
        <Button
          size="sm"
          variant="secondary"
          onClick={() =>
            check.mutate(
              { id: item.id, status: 'ok', note: 'Verified by owner' },
              { onSuccess: () => toast('Marked as connected', 'success'), onError: onErr },
            )
          }
        >
          I did it
        </Button>
      );
    default:
      return null;
  }
}

function NeedsYouList({
  items,
  apps,
  onOpen,
}: {
  items: NeedsYouItem[];
  apps: JobApplication[];
  onOpen: (id: string) => void;
}) {
  if (!items.length) return <Empty>Nothing needs you. Agents keep going within your rules.</Empty>;
  return (
    <ul>
      {items.map((n) => {
        const Icon = KIND_ICON[n.kind] ?? HelpCircle;
        return (
          <li
            key={`${n.source}-${n.id}`}
            data-testid="needs-you-item"
            data-source={n.source}
            data-kind={n.kind}
            data-id={n.id}
            className="flex flex-col gap-2 border-b border-border/50 px-4 py-3 last:border-b-0"
          >
            <div className="flex items-start gap-2.5">
              <Icon
                className={`mt-0.5 size-4 shrink-0 ${n.source === 'approval' ? 'text-ai' : 'text-warning'}`}
              />
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] font-medium text-foreground">{n.title}</p>
                {n.detail ? <p className="text-xs text-muted-foreground">{n.detail}</p> : null}
                {n.resumePoint ? (
                  <p className="mt-1 text-xs text-foreground/80" data-testid="needs-you-resume">
                    <span className="text-faint-foreground">Materials are saved; resume at: </span>
                    {n.resumePoint}
                  </p>
                ) : null}
              </div>
              {n.applicationId ? (
                <Button size="xs" variant="ghost" onClick={() => onOpen(n.applicationId!)}>
                  Open <ArrowUpRight />
                </Button>
              ) : null}
            </div>
            <div className="pl-6.5">
              <NeedsYouActions item={n} apps={apps} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function AppLine({ a, onOpen, extra }: { a: JobApplication; onOpen: (id: string) => void; extra?: string }) {
  const tz = useTimezone();
  return (
    <ListRow onClick={() => onOpen(a.id)} testId="today-app-row" id={a.id}>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-medium">
          {a.company} <span className="font-normal text-muted-foreground">— {a.role}</span>
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {extra ?? a.nextAction ?? a.lastEvent ?? ''}
          {a.nextActionDueAt ? ` · due ${dateTimeLabel(a.nextActionDueAt, tz)}` : ''}
        </span>
      </span>
      <StageBadge stage={a.stage} />
    </ListRow>
  );
}

/** Jobs Today: what needs attention now (brief §7 "Today"). */
export function TodayView({ onOpen }: { onOpen: (applicationId: string) => void }) {
  const tz = useTimezone();
  const b = useJobBriefing();
  const open = useJobApplicationsList({ stage: 'open', sort: 'next_action' });
  if (!b.data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const m = todayModel(b.data, open.data ?? [], new Date().toISOString());
  const appName = (id: string | null) => {
    const a = (open.data ?? []).find((x) => x.id === id);
    return a ? `${a.company} — ${a.role}` : null;
  };
  return (
    <div
      className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]"
      data-testid="jobs-today"
    >
      <div className="flex flex-col gap-4">
        <Section title="Needs you" count={m.needsYou.length} testId="jobs-needs-you" tone="attention">
          <NeedsYouList items={m.needsYou} apps={open.data ?? []} onOpen={onOpen} />
        </Section>
        <Section title="Ready to submit" count={m.ready.length} testId="jobs-ready">
          {m.ready.length ? (
            m.ready.map((a) => (
              <AppLine key={a.id} a={a} onOpen={onOpen} extra="Materials saved and frozen" />
            ))
          ) : (
            <Empty>No prepared applications waiting.</Empty>
          )}
        </Section>
        <Section title="Interviews" count={m.interviews.length} testId="jobs-interviews">
          {m.interviews.length ? (
            m.interviews.map((a) => <AppLine key={a.id} a={a} onOpen={onOpen} />)
          ) : (
            <Empty>No interviews in progress.</Empty>
          )}
        </Section>
      </div>
      <div className="flex flex-col gap-4">
        <Section title="Replies due" count={m.repliesDue.length} testId="jobs-replies" tone="attention">
          {m.repliesDue.length ? (
            m.repliesDue.map((r) => (
              <ListRow
                key={r.conversationId}
                testId="jobs-reply-row"
                id={r.conversationId}
                onClick={r.applicationId ? () => onOpen(r.applicationId!) : undefined}
              >
                <Send className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-medium">
                    {r.subject ?? r.summary ?? 'Conversation'}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {appName(r.applicationId) ?? (r.status === 'unresolved' ? 'Not linked yet' : '')}
                    {r.replyDueAt ? ` · reply by ${dateTimeLabel(r.replyDueAt, tz)}` : ''}
                  </span>
                </span>
              </ListRow>
            ))
          ) : (
            <Empty>Nobody is waiting for your reply.</Empty>
          )}
        </Section>
        <Section title="Follow-ups and next actions due" count={m.followUps.length} testId="jobs-followups">
          {m.followUps.length ? (
            m.followUps.map((f) => (
              <ListRow key={f.applicationId} onClick={() => onOpen(f.applicationId)} id={f.applicationId}>
                <CalendarClock className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-medium">
                    {f.company} <span className="font-normal text-muted-foreground">— {f.role}</span>
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {f.what} · {dateLabel(f.dueAt, tz)}
                  </span>
                </span>
              </ListRow>
            ))
          ) : (
            <Empty>Nothing due today.</Empty>
          )}
        </Section>
        <Section title="Interrupted — resume" count={m.interrupted.length} testId="jobs-interrupted">
          {m.interrupted.length ? (
            m.interrupted.map((i) => (
              <ListRow
                key={`${i.kind}-${i.id}`}
                id={i.id}
                testId="jobs-interrupted-row"
                onClick={i.applicationId ? () => onOpen(i.applicationId!) : undefined}
              >
                <AlertTriangle className="size-3.5 shrink-0 text-warning" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13.5px] font-medium">{i.title}</span>
                  {i.resumePoint ? (
                    <span className="block text-xs text-muted-foreground">Resume at: {i.resumePoint}</span>
                  ) : null}
                  <span className="block text-[11px] text-faint-foreground">
                    {[i.agentId, i.claimedBy ? `claimed by ${i.claimedBy}` : null, dateTimeLabel(i.at, tz)]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
              </ListRow>
            ))
          ) : (
            <Empty>No interrupted work.</Empty>
          )}
        </Section>
        <Section title="Agents working now" count={m.claims.length} testId="jobs-claims">
          {m.claims.length ? (
            m.claims.map((c) => {
              const appId = c.resource.startsWith('submission:') ? c.resource.slice(11) : null;
              return (
                <ListRow
                  key={c.id}
                  id={c.id}
                  onClick={appId ? () => onOpen(appId) : undefined}
                  testId="jobs-claim-row"
                >
                  <Bot className="size-3.5 shrink-0 text-ai" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px]">
                      <span className="font-medium">{c.agentId}</span>{' '}
                      <span className="text-muted-foreground">{c.purpose ?? c.resource}</span>
                    </span>
                    <span className="block text-[11px] text-faint-foreground">
                      {(appId && appName(appId)) || c.resource} · until {dateTimeLabel(c.expiresAt, tz)}
                    </span>
                  </span>
                </ListRow>
              );
            })
          ) : (
            <Empty>No agent holds a task right now.</Empty>
          )}
        </Section>
      </div>
    </div>
  );
}
