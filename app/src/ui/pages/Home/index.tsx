import { useMemo, useState } from 'react';
import { CalendarCheck, Sparkles, X } from 'lucide-react';
import { cn } from '@ui/lib/utils';
import { collectSections } from '../../lib/collect';
import { ChatView } from '../../chat/ChatView';
import { ChatHistory } from '../../chat/History';
import { useChatUi } from '../../chat/store';
import { useTimeReport } from '../../hooks/reports';
import { useCurrentSession, useToday } from '../../hooks/sessions';
import { usePreference } from '../../hooks/preferences';
import { daySummary, greetingFor, localHour } from './summary';
import { demoUserName } from '../../demo/flags';

/**
 * ✦ Home (DECISIONS §24): the AI chat in the centre and Today's sections as a slim right rail
 * (Now, Next, pending Check-in, Outcomes, stats line, MCP approvals — the files in ../Today/sections).
 */
const rail = collectSections(import.meta.glob('../Today/sections/*.tsx', { eager: true }));

function Greeting() {
  const tz = usePreference('work.timezone') ?? undefined;
  const name = usePreference('profile.name');
  const today = useToday();
  const report = useTimeReport('day');
  const cur = useCurrentSession();
  const target = Math.round(((usePreference('allocation.career_target') as number | undefined) ?? 0.6) * 100);
  const m = report.data?.metrics;
  const outcomesData = today.data?.outcomes;
  const summary = useMemo(() => {
    const outcomes = outcomesData ?? [];
    return daySummary({
      outcomesOpen: outcomes.filter((o) => !o.done).length,
      outcomesDone: outcomes.filter((o) => o.done).length,
      plannedMin: m?.planned_work_min ?? 0,
      plannedCareerPct: m?.planned_career_share?.pct ?? null,
      careerTargetPct: target,
      untrackedMin: m?.untracked_min ?? 0,
      running: cur.data?.session?.state === 'running' ? cur.data.session.title : null,
    });
  }, [outcomesData, m, target, cur.data]);
  return (
    <div className="min-w-0">
      <h1 className="text-[22px] font-semibold tracking-tight max-sm:text-lg" data-testid="page-title">
        {greetingFor(localHour(new Date(), tz), demoUserName() ?? name)}
      </h1>
      <p
        className="mt-0.5 truncate text-sm text-muted-foreground max-sm:line-clamp-2 max-sm:text-[13px] max-sm:whitespace-normal"
        data-testid="home-summary"
      >
        {today.data || report.data ? summary : ' '}
      </p>
    </div>
  );
}

function EmptyHero() {
  return (
    <div className="flex flex-col gap-2 pt-2 sm:pt-6">
      <span className="flex size-10 items-center justify-center rounded-2xl bg-ai-soft">
        <Sparkles className="size-5 text-ai" />
      </span>
      <h2 className="mt-2 text-[22px] font-semibold tracking-tight text-foreground sm:text-[26px]">
        What should we work on?
      </h2>
      <p className="max-w-[520px] text-[14.5px] leading-relaxed text-muted-foreground">
        Plan, log, ask about your time, or change anything in Founder OS. Simple commands like{' '}
        <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[12.5px] text-foreground/90">
          add task draft the proposal 90m Client work
        </span>{' '}
        run right here on your Mac, even offline.
      </p>
    </div>
  );
}

export default function HomePage() {
  const hasThread = useChatUi((s) => !!s.activeThreadId);
  // Below md (web version on a phone or a narrow tablet, DECISIONS §34) the Today rail becomes a drawer.
  const [railOpen, setRailOpen] = useState(false);
  return (
    <div className="relative flex h-full min-h-0" data-testid="home">
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex shrink-0 items-start justify-between gap-4 px-6 pt-5 pb-3 max-sm:px-4 max-sm:pt-4 max-sm:pb-1">
          <div className="mx-auto flex w-full max-w-[760px] items-start justify-between gap-4 max-sm:gap-2">
            <Greeting />
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setRailOpen(true)}
                className="hidden h-9 items-center gap-1.5 rounded-md border px-2.5 text-sm text-muted-foreground hover:text-foreground max-md:flex max-sm:w-9 max-sm:justify-center max-sm:px-0"
                data-testid="home-rail-open"
                aria-label="Show today"
              >
                <CalendarCheck className="size-4" /> <span className="max-sm:sr-only">Today</span>
              </button>
              <ChatHistory />
            </div>
          </div>
        </header>
        <div className="min-h-0 flex-1">
          <ChatView variant="home" empty={hasThread ? undefined : <EmptyHero />} />
        </div>
      </section>
      {railOpen ? (
        <div
          className="fixed inset-0 z-30 bg-black/50 md:hidden"
          onClick={() => setRailOpen(false)}
          aria-hidden
        />
      ) : null}
      <aside
        className={cn(
          'home-rail flex w-[340px] shrink-0 flex-col gap-3 overflow-y-auto border-l border-border bg-background/60 p-4',
          'max-md:fixed max-md:inset-y-0 max-md:right-0 max-md:z-40 max-md:w-[min(360px,92vw)] max-md:bg-background max-md:pt-[max(1rem,env(safe-area-inset-top))] max-md:pb-[max(1rem,env(safe-area-inset-bottom))] max-md:shadow-2xl',
          !railOpen && 'max-md:hidden',
        )}
        data-testid="home-rail"
        data-open={railOpen ? 'true' : 'false'}
        aria-label="Today"
      >
        <div className="hidden items-center justify-between max-md:flex">
          <span className="text-sm font-semibold">Today</span>
          <button
            type="button"
            className="rounded-md p-1.5 text-muted-foreground hover:text-foreground max-md:p-2"
            onClick={() => setRailOpen(false)}
            aria-label="Close today"
            data-testid="home-rail-close"
          >
            <X className="size-4" />
          </button>
        </div>
        {rail.map(({ id, Component }) => (
          <section key={id} id={`today-${id}`}>
            <Component />
          </section>
        ))}
      </aside>
    </div>
  );
}
