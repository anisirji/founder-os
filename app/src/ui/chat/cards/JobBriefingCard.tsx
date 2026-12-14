import { ArrowUpRight, Briefcase } from 'lucide-react';
import type { ChatCard } from '@shared/chat';
import { cn } from '../../lib/utils';

type Card = Extract<ChatCard, { kind: 'job_briefing' }>;

/** "Continue my job search": the briefing at a glance (counts + the first things to look at). */
export function JobBriefingCard({ card, onOpen }: { card: Card; onOpen: (path: string) => void }) {
  const c = card.counts;
  const stats: { label: string; value: number; warn?: boolean }[] = [
    { label: 'need you', value: c.needsYou, warn: c.needsYou > 0 },
    { label: 'replies due', value: c.repliesDue, warn: c.repliesDue > 0 },
    { label: 'ready', value: c.ready },
    { label: 'interviews', value: c.interviews },
    { label: 'interrupted', value: c.interrupted, warn: c.interrupted > 0 },
  ];
  return (
    <div
      className="overflow-hidden rounded-xl border border-border bg-surface shadow-card"
      data-testid="chat-job-briefing"
      data-needs-you={c.needsYou}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border/70 px-3.5 py-2">
        <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint-foreground">
          <Briefcase className="size-3.5" /> Job search · policy v{card.policyVersion}
        </span>
        <button
          type="button"
          onClick={() => onOpen(card.href)}
          className="text-xs text-muted-foreground hover:text-foreground"
        >
          Open Jobs ↗
        </button>
      </div>
      <dl className="grid grid-cols-5 gap-px bg-border/60">
        {stats.map((s) => (
          <div key={s.label} className="flex flex-col gap-0.5 bg-surface px-3 py-2">
            <dt className="text-[11px] text-muted-foreground">{s.label}</dt>
            <dd
              className={cn(
                'tabular text-lg font-semibold leading-6',
                s.warn ? 'text-warning' : 'text-foreground',
              )}
            >
              {s.value}
            </dd>
          </div>
        ))}
      </dl>
      {card.rows.length ? (
        <ul className="py-1">
          {card.rows.map((r) => (
            <li key={`${r.status}-${r.id}`} data-testid="chat-card-row" data-id={r.id}>
              <button
                type="button"
                onClick={() => r.href && onOpen(r.href)}
                className="group flex w-full items-center gap-2.5 px-3.5 py-2 text-left outline-none hover:bg-surface-2 focus-visible:bg-surface-2"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-medium text-foreground">{r.title}</span>
                  {r.subtitle ? (
                    <span className="block truncate text-xs text-muted-foreground">{r.subtitle}</span>
                  ) : null}
                </span>
                {r.status ? (
                  <span className="shrink-0 rounded-full border border-border px-1.5 py-px text-[10.5px] text-muted-foreground">
                    {r.status}
                  </span>
                ) : null}
                <ArrowUpRight className="size-3.5 shrink-0 text-faint-foreground opacity-0 transition-opacity group-hover:opacity-100" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-3.5 py-2.5 text-[13px] text-muted-foreground">Nothing needs you right now.</p>
      )}
    </div>
  );
}
