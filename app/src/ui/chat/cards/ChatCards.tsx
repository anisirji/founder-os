import { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CalendarRange,
  Check,
  CheckCircle2,
  KeyRound,
  Lock,
  Minus,
  Plus,
  Settings2,
} from 'lucide-react';
import type { CardRow, ChatCard, PlanCardChange } from '@shared/chat';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { StatTile, fmtMinutes } from '../../components/reports';
import { ProjectDot } from '../../components/common/ProjectChip';
import { findProject } from '../../lib/projects';
import { cn } from '../../lib/utils';
import { useProjectRefs } from '../../hooks/sessions';
import type { ProjectRef } from '../../types';
import { CheckinCard } from './CheckinCard';
import { InboxCard } from './InboxCard';
import { JobBriefingCard } from './JobBriefingCard';

export interface CardHandlers {
  open(path: string): void;
  apply(card: ChatCard): void;
  discard(card: ChatCard): void;
  undo(card: ChatCard): void;
  /** compact layout (⌘J panel) */
  compact?: boolean;
}

const Shell = ({
  children,
  className,
  ...rest
}: React.HTMLAttributes<HTMLDivElement> & { children: React.ReactNode }) => (
  <div
    className={cn('overflow-hidden rounded-xl border border-border bg-surface shadow-card', className)}
    {...rest}
  >
    {children}
  </div>
);

const Head = ({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) => (
  <div className="flex items-center justify-between gap-2 border-b border-border/70 px-3.5 py-2">
    <span className="text-[11px] font-semibold uppercase tracking-wider text-faint-foreground">
      {children}
    </span>
    {right}
  </div>
);

function Row({
  row,
  projects,
  onOpen,
}: {
  row: CardRow;
  projects: ProjectRef[];
  onOpen: (p: string) => void;
}) {
  const p = findProject(projects, row.projectId);
  const body = (
    <>
      <span className="mt-[7px] self-start" aria-hidden data-project={p?.colorKey ?? 'unknown'}>
        <span className="block size-2 rounded-full bg-project" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-medium text-foreground">{row.title}</span>
        {row.subtitle ? (
          <span className="block truncate text-xs text-muted-foreground">{row.subtitle}</span>
        ) : null}
      </span>
      {row.status ? (
        <span className="shrink-0 rounded-full border border-border px-1.5 py-px text-[10.5px] text-muted-foreground">
          {row.status}
        </span>
      ) : null}
      {row.href ? (
        <ArrowUpRight className="size-3.5 shrink-0 text-faint-foreground opacity-0 transition-opacity group-hover:opacity-100" />
      ) : null}
    </>
  );
  return (
    <li data-testid="chat-card-row" data-id={row.id}>
      {row.href ? (
        <button
          type="button"
          onClick={() => onOpen(row.href!)}
          className="group flex w-full items-center gap-2.5 px-3.5 py-2 text-left outline-none hover:bg-surface-2 focus-visible:bg-surface-2"
        >
          {body}
        </button>
      ) : (
        <div className="flex items-center gap-2.5 px-3.5 py-2">{body}</div>
      )}
    </li>
  );
}

const OP = {
  add: { Icon: Plus, cls: 'text-success bg-success/12', label: 'Add' },
  move: { Icon: ArrowRight, cls: 'text-info bg-info/12', label: 'Move' },
  remove: { Icon: Minus, cls: 'text-danger bg-danger/12', label: 'Remove' },
} as const;

function ChangeRow({ c, projects }: { c: PlanCardChange; projects: ProjectRef[] }) {
  const op = OP[c.op];
  const p = findProject(projects, c.projectId);
  return (
    <li className={cn('flex items-center gap-2.5 px-3.5 py-1.5 text-[13px]', c.locked && 'opacity-60')}>
      <span
        className={cn('flex size-5 shrink-0 items-center justify-center rounded', op.cls)}
        aria-label={op.label}
      >
        <op.Icon className="size-3" />
      </span>
      <ProjectDot colorKey={p?.colorKey ?? 'unknown'} />
      <span
        className={cn(
          'min-w-0 flex-1 truncate',
          c.op === 'remove' && 'line-through decoration-faint-foreground',
        )}
      >
        {c.title}
      </span>
      {c.locked ? <Lock className="size-3 text-faint-foreground" aria-label="Locked" /> : null}
      <span className="tabular shrink-0 text-xs text-muted-foreground">
        {c.before && c.after && c.before !== c.after ? (
          <>
            <span className="line-through opacity-70">{c.before}</span> → {c.after}
          </>
        ) : (
          (c.after ?? c.before)
        )}
      </span>
    </li>
  );
}

function StatusBadge({ status, undone }: { status: string; undone?: boolean }) {
  if (undone) return <Badge>Undone</Badge>;
  if (status === 'applied')
    return (
      <Badge tone="success">
        <Check /> Applied
      </Badge>
    );
  if (status === 'discarded') return <Badge>Discarded</Badge>;
  return <Badge tone="ai">Preview</Badge>;
}

function PlanCard({
  card,
  h,
  projects,
}: {
  card: Extract<ChatCard, { kind: 'plan' }>;
  h: CardHandlers;
  projects: ProjectRef[];
}) {
  const pending = card.status === 'pending';
  return (
    <Shell
      data-testid="chat-plan-card"
      data-state={card.undone ? 'undone' : card.status}
      className="border-ai/25"
    >
      <Head right={<StatusBadge status={card.status} undone={card.undone} />}>
        {card.title} · {card.changes.length} change{card.changes.length === 1 ? '' : 's'}
      </Head>
      {card.summary ? (
        <p className="px-3.5 pt-2.5 text-[13px] text-muted-foreground">{card.summary}</p>
      ) : null}
      {card.changes.length ? (
        <ul className="py-1.5">
          {card.changes.slice(0, 12).map((c) => (
            <ChangeRow key={`${c.op}-${c.id}`} c={c} projects={projects} />
          ))}
          {card.changes.length > 12 ? (
            <li className="px-3.5 py-1 text-xs text-faint-foreground">+{card.changes.length - 12} more</li>
          ) : null}
        </ul>
      ) : null}
      {card.warnings.length ? (
        <ul className="mx-3.5 mb-2 flex flex-col gap-1 rounded-md bg-warning/8 px-2.5 py-1.5 text-xs text-warning">
          {card.warnings.map((w) => (
            <li key={w} className="flex items-start gap-1.5">
              <AlertTriangle className="mt-px size-3 shrink-0" /> {w}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 border-t border-border/70 px-3.5 py-2.5">
        {pending ? (
          <>
            <Button
              size="sm"
              data-testid="chat-plan-apply"
              onClick={() => h.apply(card)}
              disabled={!card.changes.length && !card.confirmationId}
            >
              <Check /> Apply
            </Button>
            <Button size="sm" variant="ghost" data-testid="chat-plan-discard" onClick={() => h.discard(card)}>
              Discard
            </Button>
          </>
        ) : card.status === 'applied' && card.undoToken && !card.undone ? (
          <Button size="sm" variant="ghost" data-testid="chat-plan-undo" onClick={() => h.undo(card)}>
            Undo
          </Button>
        ) : null}
        {card.date ? (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            data-testid="chat-plan-preview"
            onClick={() => h.open(`/timeline?view=day&date=${card.date}`)}
          >
            <CalendarRange /> {pending ? 'Preview on Timeline' : 'Open Timeline'}
          </Button>
        ) : null}
      </div>
    </Shell>
  );
}

function ConfirmCard({
  card,
  h,
  projects,
}: {
  card: Extract<ChatCard, { kind: 'confirm' }>;
  h: CardHandlers;
  projects: ProjectRef[];
}) {
  return (
    <Shell
      data-testid="chat-confirm-card"
      data-state={card.undone ? 'undone' : card.status}
      className="border-ai/25"
    >
      <Head right={<StatusBadge status={card.status} undone={card.undone} />}>
        {card.command.replace(/_/g, ' ')} · {card.entityCount} item{card.entityCount === 1 ? '' : 's'}
      </Head>
      <p className="px-3.5 pt-2.5 text-[13px] text-muted-foreground">{card.reason}</p>
      {card.rows.length ? (
        <ul className="py-1">
          {card.rows.map((r) => (
            <Row key={r.id} row={{ ...r, href: null }} projects={projects} onOpen={h.open} />
          ))}
        </ul>
      ) : null}
      {card.status === 'pending' ? (
        <div className="flex gap-2 border-t border-border/70 px-3.5 py-2.5">
          <Button size="sm" data-testid="chat-confirm-apply" onClick={() => h.apply(card)}>
            <Check /> Confirm
          </Button>
          <Button size="sm" variant="ghost" onClick={() => h.discard(card)}>
            Discard
          </Button>
        </div>
      ) : null}
    </Shell>
  );
}

function ReportCard({
  card,
  h,
  projects,
}: {
  card: Extract<ChatCard, { kind: 'report' }>;
  h: CardHandlers;
  projects: ProjectRef[];
}) {
  const m = card.metrics;
  const max = Math.max(1, ...card.projects.map((p) => Math.max(p.plannedMin, p.recordedMin)));
  const pct = (v: number | null) => (v == null ? '—' : `${v}%`);
  return (
    <Shell data-testid="chat-report-card">
      <Head
        right={
          <button
            type="button"
            onClick={() => h.open(card.href)}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            Open review ↗
          </button>
        }
      >
        {card.period === 'day' ? `Day · ${card.start}` : `Week · ${card.start} – ${card.end}`}
      </Head>
      <div className={cn('grid gap-2 p-3', h.compact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4')}>
        <StatTile label="Plan match" value={pct(m.planMatchPct)} hint={`coverage ${pct(m.coveragePct)}`} />
        <StatTile
          label="Career"
          value={pct(m.careerPct)}
          hint={
            <span className={cn(m.careerPct != null && m.careerPct < m.careerTargetPct && 'text-warning')}>
              target {m.careerTargetPct}%
            </span>
          }
        />
        <StatTile
          label="Worked in plan"
          value={fmtMinutes(m.workedInPlanMin)}
          hint={`of ${fmtMinutes(m.plannedMin)} planned`}
        />
        <StatTile
          label="Untracked"
          value={fmtMinutes(m.untrackedMin)}
          hint={
            m.breakRanOverMin
              ? `break ran over by ${fmtMinutes(m.breakRanOverMin)}`
              : [
                  m.breaksInPlanMin ? `breaks ${fmtMinutes(m.breaksInPlanMin)}` : null,
                  m.unplannedMin ? `unplanned ${fmtMinutes(m.unplannedMin)}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || 'in planned work'
          }
        />
      </div>
      {card.projects.length ? (
        <ul className="flex flex-col gap-1.5 px-3.5 pb-3" aria-label="Planned vs recorded by project">
          {card.projects.map((p) => {
            const proj = findProject(projects, p.projectId);
            return (
              <li
                key={p.projectId}
                className="grid grid-cols-[88px_1fr_auto] items-center gap-2 text-xs"
                data-project={proj?.colorKey ?? 'unknown'}
              >
                <span className="truncate text-muted-foreground">{proj?.name ?? 'No project'}</span>
                <span className="relative h-3.5">
                  <span
                    className="absolute inset-y-0 left-0 rounded-sm border border-project/60"
                    style={{ width: `${(p.plannedMin / max) * 100}%` }}
                  />
                  <span
                    className="absolute inset-y-[3px] left-0 rounded-sm bg-project"
                    style={{ width: `${(p.recordedMin / max) * 100}%` }}
                  />
                </span>
                <span className="tabular text-muted-foreground">
                  {fmtMinutes(p.recordedMin)}
                  <span className="text-faint-foreground"> / {fmtMinutes(p.plannedMin)}</span>
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </Shell>
  );
}

/** Renders the cards of one assistant message. */
export function ChatCards({ cards, h }: { cards: ChatCard[]; h: CardHandlers }) {
  const projects = useProjectRefs();
  const list = useMemo(() => cards, [cards]);
  if (!list.length) return null;
  return (
    <div className="flex w-full flex-col gap-2">
      {list.map((card) => {
        switch (card.kind) {
          case 'rows':
            return (
              <Shell key={card.id} data-testid="chat-rows-card" data-entity={card.entity}>
                <Head>{card.title}</Head>
                <ul className="py-1">
                  {card.rows.map((r) => (
                    <Row key={r.id} row={r} projects={projects} onOpen={h.open} />
                  ))}
                </ul>
                {card.more ? (
                  <p className="px-3.5 pb-2 text-xs text-faint-foreground">+{card.more} more</p>
                ) : null}
              </Shell>
            );
          case 'plan':
            return <PlanCard key={card.id} card={card} h={h} projects={projects} />;
          case 'confirm':
            return <ConfirmCard key={card.id} card={card} h={h} projects={projects} />;
          case 'report':
            return <ReportCard key={card.id} card={card} h={h} projects={projects} />;
          case 'job_briefing':
            return <JobBriefingCard key={card.id} card={card} onOpen={h.open} />;
          case 'checkin':
            return <CheckinCard key={card.id} checkinId={card.checkinId} />;
          case 'inbox':
            return <InboxCard key={card.id} itemId={card.inboxItemId} onOpen={h.open} />;
          case 'navigate':
            return (
              <button
                key={card.id}
                type="button"
                data-testid="chat-navigate-card"
                onClick={() => h.open(card.path)}
                className="flex items-center gap-2 self-start rounded-lg border border-border bg-surface px-3 py-1.5 text-[13px] text-foreground hover:bg-surface-2"
              >
                <ArrowUpRight className="size-3.5 text-ai" /> {card.label}
              </button>
            );
          case 'settings':
            return (
              <Shell
                key={card.id}
                data-testid="chat-settings-card"
                className="flex items-center gap-3 px-3.5 py-3"
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-ai-soft text-ai">
                  {card.section === 'ai' ? <KeyRound className="size-4" /> : <Settings2 className="size-4" />}
                </span>
                <p className="min-w-0 flex-1 text-[13px] text-muted-foreground">{card.body}</p>
                <Button
                  size="sm"
                  variant="ai"
                  data-testid="chat-settings-open"
                  onClick={() => h.open(`/settings?section=${card.section}`)}
                >
                  {card.title}
                </Button>
              </Shell>
            );
          case 'done':
            return (
              <div
                key={card.id}
                data-testid="chat-done-chip"
                className="flex items-center gap-2 self-start rounded-full border border-border bg-surface-2/70 px-2.5 py-1 text-xs text-muted-foreground"
              >
                <CheckCircle2 className="size-3.5 text-success" />
                <span className="text-foreground/90">{card.label}</span>
                {card.detail ? <span className="text-faint-foreground">· {card.detail}</span> : null}
              </div>
            );
          case 'error':
            return (
              <div
                key={card.id}
                data-testid="chat-error-card"
                className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger/8 px-3.5 py-2.5 text-[13px] text-danger"
              >
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <span>{card.message}</span>
              </div>
            );
          default:
            return null;
        }
      })}
    </div>
  );
}
