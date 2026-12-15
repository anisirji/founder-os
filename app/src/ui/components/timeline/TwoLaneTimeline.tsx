import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import FullCalendar, { type CalendarRef, type EventInput } from '@fullcalendar/react';
import timeGridPlugin from '@fullcalendar/react/timegrid';
import dayGridPlugin from '@fullcalendar/react/daygrid';
import interactionPlugin from '@fullcalendar/react/interaction';
import classicTheme from '@fullcalendar/react/themes/classic';
import '@fullcalendar/react/skeleton.css';
import '@fullcalendar/react/themes/classic/theme.css';
import '@fullcalendar/react/themes/classic/palette.css';
import './timeline.css';
import { addDays, addMonths, addWeeks, endOfWeek, format, isSameMonth, startOfWeek } from 'date-fns';
import {
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudOff,
  Lock,
  RefreshCw,
  Shield,
  Sparkles,
  TriangleAlert,
} from 'lucide-react';
import { Button } from '../ui/button';
import { Switch } from '../ui/switch';
import { cn } from '../../lib/utils';
import { formatMinutes, formatTimeRange } from '../../lib/format';
import type {
  PlanBlockVM,
  ProjectRef,
  RecordedSegmentVM,
  ScheduleProposalVM,
  SegmentRef,
  SyncStateVM,
  TimelineView,
} from '../../types';
import {
  buildMonthSummaries,
  buildTimelineEvents,
  parseEventId,
  type DaySummary,
  type LaneEventProps,
} from './lanes';
import { TimelineLegend } from './TimelineLegend';

export interface BlockChange {
  id: string;
  start: string;
  end: string;
  how: 'move' | 'resize';
}

export interface TwoLaneTimelineProps {
  view: TimelineView;
  /** Anchor date (yyyy-mm-dd) */
  date: string;
  onViewChange: (view: TimelineView) => void;
  onDateChange: (date: string) => void;

  projects: ProjectRef[];
  planBlocks: PlanBlockVM[];
  recorded: RecordedSegmentVM[];
  /** Superseded plan block versions (plan_blocks with superseded_by set). */
  superseded?: PlanBlockVM[];
  showOriginal: boolean;
  onShowOriginalChange: (show: boolean) => void;

  /** AI schedule proposal rendered as ghost blocks with an Apply / Discard bar. */
  proposal?: ScheduleProposalVM | null;
  onPlanMyDay?: () => void;
  planning?: boolean;
  onApplyProposal?: (id: string) => void;
  onDiscardProposal?: (id: string) => void;

  /** Drag-select on empty space. */
  onCreateBlock?: (range: { start: string; end: string }) => void;
  /** Move or resize of a plan block. Return false (or a Promise of false) to revert, e.g. when validation fails. */
  onBlockChange?: (change: BlockChange) => boolean | void | Promise<boolean | void>;
  onSegmentClick?: (ref: SegmentRef) => void;

  syncState?: SyncStateVM;
  onSyncClick?: () => void;
  onReview?: () => void;

  workingHours?: { daysOfWeek: number[]; startTime: string; endTime: string };
  slotMinTime?: string;
  slotMaxTime?: string;
  scrollTime?: string;
  /** IANA zone, e.g. "Asia/Kolkata"; defaults to the runtime's local zone. */
  timeZone?: string;
  /** Fixed "now" (tests/screenshots). */
  now?: string;
  height?: number | 'auto';
  firstDay?: number;
  className?: string;
  /** Let the user drag fixed/protected blocks; `onBlockChange` must then ask for confirmation. */
  allowLockedDrag?: boolean;
  /** Extra toolbar controls (e.g. "Fill my day"), rendered before "Plan my day". */
  toolbarExtra?: ReactNode;
  /** Replaces the default proposal bar (e.g. a richer diff panel). */
  renderProposalBar?: (proposal: ScheduleProposalVM) => ReactNode;
}

const FC_VIEW: Record<TimelineView, string> = {
  day: 'timeGridDay',
  week: 'timeGridWeek',
  month: 'dayGridMonth',
};

function parseDay(date: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}
const toDay = (d: Date) => format(d, 'yyyy-MM-dd');

export function timelineTitle(view: TimelineView, date: string, firstDay = 1): string {
  const d = parseDay(date);
  if (view === 'day') return format(d, 'EEE d MMM yyyy');
  if (view === 'month') return format(d, 'MMMM yyyy');
  const s = startOfWeek(d, { weekStartsOn: firstDay as 0 | 1 });
  const e = endOfWeek(d, { weekStartsOn: firstDay as 0 | 1 });
  return isSameMonth(s, e)
    ? `${format(s, 'd')} – ${format(e, 'd MMM yyyy')}`
    : `${format(s, 'd MMM')} – ${format(e, 'd MMM yyyy')}`;
}

function shiftDate(view: TimelineView, date: string, dir: 1 | -1): string {
  const d = parseDay(date);
  if (view === 'day') return toDay(addDays(d, dir));
  if (view === 'week') return toDay(addWeeks(d, dir));
  return toDay(addMonths(d, dir));
}

function SyncChip({ state, onClick }: { state: SyncStateVM; onClick?: () => void }) {
  const Icon =
    state.status === 'offline'
      ? CloudOff
      : state.status === 'error'
        ? TriangleAlert
        : state.status === 'syncing'
          ? RefreshCw
          : Cloud;
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid="sync-chip"
      data-state={state.status === 'syncing' ? 'synced' : state.status}
      className={cn(
        'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring',
        state.status === 'error'
          ? 'border-danger/30 bg-danger/10 text-danger'
          : 'border-border text-muted-foreground hover:text-foreground',
      )}
    >
      <Icon className={cn('size-3.5', state.status === 'syncing' && 'animate-spin')} aria-hidden />
      {state.label}
    </button>
  );
}

function SegmentedViews({ view, onChange }: { view: TimelineView; onChange: (v: TimelineView) => void }) {
  const views: TimelineView[] = ['day', 'week', 'month'];
  return (
    <div
      role="radiogroup"
      aria-label="Timeline range"
      className="inline-flex rounded-md border border-border bg-surface-2 p-0.5 max-sm:-order-3"
    >
      {views.map((v) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={view === v}
          onClick={() => onChange(v)}
          onKeyDown={(e) => {
            const i = views.indexOf(view);
            if (e.key === 'ArrowRight') onChange(views[(i + 1) % views.length]!);
            if (e.key === 'ArrowLeft') onChange(views[(i + views.length - 1) % views.length]!);
          }}
          tabIndex={view === v ? 0 : -1}
          data-testid={`timeline-view-${v}`}
          className={cn(
            'h-7 rounded-[5px] px-3 text-xs font-medium capitalize outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-8',
            view === v
              ? 'bg-surface text-foreground shadow-card'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {v}
        </button>
      ))}
    </div>
  );
}

function BlockContent({
  title,
  p,
  start,
  end,
}: {
  title: string;
  p: LaneEventProps;
  start: Date | null;
  end: Date | null;
}) {
  const minutes = start && end ? (end.getTime() - start.getTime()) / 60000 : 60;
  const compact = minutes < 40;
  const time = start && end ? formatTimeRange(start, end) : '';
  const skin =
    p.lane === 'recorded'
      ? `src-${p.source ?? 'confirmed'}`
      : p.lane === 'ghost'
        ? 'ani-block-ghost'
        : p.lane === 'superseded'
          ? 'ani-block-superseded'
          : 'src-plan';
  const sourceLabel =
    p.lane === 'recorded'
      ? p.source
      : p.lane === 'ghost'
        ? `proposed (${p.ghostChange})`
        : p.lane === 'superseded'
          ? 'original plan'
          : p.kind;
  return (
    <div
      data-project={p.colorKey}
      className={cn('ani-block', skin, compact && 'ani-block-compact')}
      title={`${title} · ${time} · ${p.projectName} · ${sourceLabel}`}
    >
      <div className="flex min-w-0 items-center gap-1">
        {p.lane === 'ghost' && <Sparkles className="size-3 shrink-0 text-ai" aria-hidden />}
        {p.locked && <Lock className="size-3 shrink-0 opacity-70" aria-label="Fixed" />}
        {p.protectedBlock && !p.locked && (
          <Shield className="size-3 shrink-0 opacity-70" aria-label="Protected" />
        )}
        <span className="ani-title truncate font-medium">
          {p.lane === 'recorded' && p.source === 'unknown' ? 'Unknown' : title}
        </span>
      </div>
      {!compact && (
        <span className="truncate text-[10.5px] tabular opacity-75">
          {time}
          {p.lane === 'recorded' && p.source !== 'confirmed' ? ` · ${p.source}` : ''}
        </span>
      )}
    </div>
  );
}

function MonthSummary({ s }: { s: DaySummary }) {
  const max = Math.max(s.planMin, s.recordedMin, 1);
  const bar = (parts: { colorKey: string; min: number; source?: string }[], total: number) => (
    <div
      className="flex h-1.5 overflow-hidden rounded-full bg-surface-3"
      style={{ width: `${(total / max) * 100}%` }}
    >
      {parts.map((p, i) => (
        <div
          key={i}
          data-project={p.colorKey}
          className={p.source === 'unknown' ? 'src-unknown' : 'bg-project'}
          style={{ flex: p.min }}
        />
      ))}
    </div>
  );
  return (
    // Phones: the cells are too narrow for bars, so only the two totals show (plan above recorded).
    <div className="flex w-full flex-col gap-1 px-0.5 py-0.5 text-[10.5px] text-muted-foreground">
      <div className="flex items-center gap-1.5">
        <span className="w-3 text-faint-foreground max-sm:hidden">P</span>
        <div className="flex-1 max-sm:hidden">{bar(s.plan, s.planMin)}</div>
        <span className="tabular w-12 shrink-0 text-right whitespace-nowrap max-sm:w-full max-sm:text-[10px]">
          {s.planMin ? formatMinutes(s.planMin) : '—'}
        </span>
      </div>
      <div className="flex items-center gap-1.5">
        <span className="w-3 text-faint-foreground max-sm:hidden">R</span>
        <div className="flex-1 max-sm:hidden">
          {bar(
            s.recorded,
            s.recorded.reduce((a, b) => a + b.min, 0),
          )}
        </div>
        <span className="tabular w-12 shrink-0 text-right whitespace-nowrap max-sm:w-full max-sm:text-[10px] max-sm:text-foreground">
          {s.recordedMin ? formatMinutes(s.recordedMin) : '—'}
        </span>
      </div>
    </div>
  );
}

export function TwoLaneTimeline(props: TwoLaneTimelineProps) {
  const {
    view,
    date,
    onViewChange,
    onDateChange,
    projects,
    planBlocks,
    recorded,
    superseded,
    showOriginal,
    onShowOriginalChange,
    proposal,
    onPlanMyDay,
    planning,
    onApplyProposal,
    onDiscardProposal,
    onCreateBlock,
    onBlockChange,
    onSegmentClick,
    syncState,
    onSyncClick,
    onReview,
    workingHours = { daysOfWeek: [1, 2, 3, 4, 5, 6], startTime: '09:00', endTime: '19:00' },
    slotMinTime = '07:00',
    slotMaxTime = '22:00',
    scrollTime = '08:30',
    timeZone,
    now,
    height = 720,
    firstDay = 1,
    className,
    allowLockedDrag = false,
    toolbarExtra,
    renderProposalBar,
  } = props;
  const ref = useRef<CalendarRef>(null);

  // Keep FullCalendar in sync with the controlled view/date.
  useEffect(() => {
    const api = ref.current?.getApi();
    if (!api) return;
    if (api.view.type !== FC_VIEW[view]) api.changeView(FC_VIEW[view], date);
    else api.gotoDate(date);
  }, [view, date]);

  const events: EventInput[] = useMemo(
    () =>
      view === 'month'
        ? buildMonthSummaries(planBlocks, recorded, projects)
        : buildTimelineEvents({
            planBlocks,
            recorded,
            superseded,
            proposal,
            showOriginal,
            projects,
            lockedEditable: allowLockedDrag,
          }),
    [view, planBlocks, recorded, superseded, proposal, showOriginal, projects, allowLockedDrag],
  );

  const handleChange = async (
    how: 'move' | 'resize',
    info: { event: { id: string; start: Date | null; end: Date | null }; revert: () => void },
  ) => {
    const parsed = parseEventId(info.event.id);
    if (!parsed || parsed.lane !== 'plan' || !info.event.start || !info.event.end || !onBlockChange)
      return info.revert();
    const ok = await onBlockChange({
      id: parsed.id,
      start: info.event.start.toISOString(),
      end: info.event.end.toISOString(),
      how,
    });
    if (ok === false) info.revert();
  };

  const pendingProposal = view !== 'month' && proposal && proposal.blocks.length > 0 ? proposal : null;

  return (
    <section
      className={cn(
        'ani-timeline flex flex-col overflow-hidden rounded-xl border border-border bg-surface',
        className,
      )}
      aria-label="Timeline"
    >
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-3 py-2.5">
        <div className="flex items-center gap-1">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Previous"
            data-testid="timeline-prev"
            onClick={() => onDateChange(shiftDate(view, date, -1))}
          >
            <ChevronLeft />
          </Button>
          <Button
            size="sm"
            variant="secondary"
            data-testid="timeline-today"
            onClick={() => onDateChange(toDay(now ? new Date(now) : new Date()))}
          >
            Today
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Next"
            data-testid="timeline-next"
            onClick={() => onDateChange(shiftDate(view, date, 1))}
          >
            <ChevronRight />
          </Button>
        </div>
        <h2 className="min-w-0 text-[15px] font-semibold tracking-tight" aria-live="polite">
          {timelineTitle(view, date, firstDay)}
        </h2>
        {/* Phones: views · templates · Plan my day on one row, the fill buttons and the toggle below. */}
        <div className="ml-auto flex flex-wrap items-center gap-3 max-sm:ml-0 max-sm:w-full max-sm:gap-x-2">
          <SegmentedViews view={view} onChange={onViewChange} />
          {view !== 'month' && (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <Switch
                checked={showOriginal}
                onCheckedChange={onShowOriginalChange}
                aria-label="Show original plan"
                data-testid="timeline-show-original"
              />
              <span className="max-sm:hidden">Show original plan</span>
              <span className="sm:hidden">Original plan</span>
            </label>
          )}
          {syncState && <SyncChip state={syncState} onClick={onSyncClick} />}
          {view === 'week' && onReview && (
            <Button size="sm" variant="ghost" onClick={onReview} data-testid="timeline-review">
              Review
            </Button>
          )}
          {toolbarExtra}
          {onPlanMyDay && (
            <Button
              size="sm"
              variant="ai"
              onClick={onPlanMyDay}
              disabled={planning}
              className="max-sm:-order-1"
              data-testid="timeline-plan-my-day"
            >
              <Sparkles className={cn(planning && 'animate-pulse')} />{' '}
              {planning ? 'Planning…' : 'Plan my day'}
            </Button>
          )}
        </div>
      </div>

      {/* Proposal bar */}
      {pendingProposal && renderProposalBar && renderProposalBar(pendingProposal)}
      {pendingProposal && !renderProposalBar && (
        <div
          role="region"
          aria-label="AI schedule proposal"
          className="flex flex-wrap items-center gap-3 border-b border-ai/25 bg-ai-soft px-4 py-2"
        >
          <Sparkles className="size-4 text-ai" aria-hidden />
          <p className="min-w-0 flex-1 text-sm">
            <span className="font-medium text-foreground">Proposal</span>
            <span className="text-muted-foreground"> · {pendingProposal.summary}</span>
            <span className="text-faint-foreground">
              {' '}
              · {pendingProposal.blocks.length} changes, fixed blocks untouched
            </span>
          </p>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => onDiscardProposal?.(pendingProposal.id)}
            data-testid="proposal-discard"
          >
            Discard
          </Button>
          <Button
            size="sm"
            onClick={() => onApplyProposal?.(pendingProposal.id)}
            data-testid="proposal-apply"
          >
            Apply
          </Button>
        </div>
      )}

      <div className="min-h-0 flex-1">
        <FullCalendar
          ref={ref}
          plugins={[timeGridPlugin, dayGridPlugin, interactionPlugin, classicTheme]}
          initialView={FC_VIEW[view]}
          initialDate={date}
          headerToolbar={false}
          height={height}
          {...(timeZone ? { timeZone } : {})}
          {...(now ? { now } : {})}
          firstDay={firstDay}
          nowIndicator
          allDaySlot={false}
          slotMinTime={slotMinTime}
          slotMaxTime={slotMaxTime}
          scrollTime={scrollTime}
          slotDuration="00:30:00"
          slotHeaderFormat={{ hour: '2-digit', minute: '2-digit', hour12: false }}
          eventTimeFormat={{ hour: '2-digit', minute: '2-digit', hour12: false }}
          businessHours={workingHours}
          slotEventOverlap={false}
          eventInteractive
          editable={!!onBlockChange}
          selectable={!!onCreateBlock && view !== 'month'}
          selectMirror
          eventMinHeight={18}
          dayMaxEvents={false}
          events={events}
          dayLaneClass={(info) => cn('ani-day-lane', info.isToday && 'ani-today')}
          dayHeaderContent={(info) => {
            const dot =
              info.isToday && view !== 'month' ? (
                <span
                  className="ml-1.5 inline-block size-1.5 rounded-full align-middle max-sm:ml-1"
                  style={{ background: 'var(--now-line)' }}
                />
              ) : null;
            return (
              <div className="flex w-full flex-col items-center gap-0.5 py-1">
                <span
                  className={cn(
                    'text-xs font-medium',
                    info.isToday ? 'text-foreground' : 'text-muted-foreground',
                  )}
                >
                  {view === 'month' ? (
                    format(info.date, 'EEE')
                  ) : view === 'day' ? (
                    <>
                      {format(info.date, 'EEEE d MMM')}
                      {dot}
                    </>
                  ) : (
                    // Week on a phone: weekday over the date, so seven narrow columns stay readable.
                    <>
                      {format(info.date, 'EEE')}
                      <span className="max-sm:block">
                        {' '}
                        {format(info.date, 'd')}
                        {dot}
                      </span>
                    </>
                  )}
                </span>
                {view !== 'month' && (
                  <span className="grid w-full grid-cols-2 text-[10px] font-normal tracking-wide text-faint-foreground uppercase">
                    <span title="Plan">{view === 'day' ? 'Plan' : 'P'}</span>
                    <span title="Recorded">{view === 'day' ? 'Recorded' : 'R'}</span>
                  </span>
                )}
              </div>
            );
          }}
          eventContent={(info) => {
            const ep = info.event.extendedProps as Partial<LaneEventProps> & { summary?: DaySummary };
            if (ep.summary) return <MonthSummary s={ep.summary} />;
            return (
              <BlockContent
                title={info.event.title}
                p={ep as LaneEventProps}
                start={info.event.start}
                end={info.event.end}
              />
            );
          }}
          dayLaneDidMount={(info) => {
            // Each day column holds both lanes (CSS splits it); tests address it by date.
            info.el.setAttribute('data-testid', 'timeline-day');
            info.el.setAttribute('data-date', format(info.date, 'yyyy-MM-dd'));
          }}
          eventDidMount={(info) => {
            const ep = info.event.extendedProps as Partial<LaneEventProps>;
            if (ep.lane) setLaneTestIds(info.el, ep as LaneEventProps);
            if (ep.lane) {
              const lane =
                ep.lane === 'recorded'
                  ? `Recorded (${ep.source})`
                  : ep.lane === 'ghost'
                    ? 'Proposed'
                    : ep.lane === 'superseded'
                      ? 'Original plan'
                      : 'Plan';
              info.el.setAttribute(
                'aria-label',
                `${lane}: ${info.event.title}, ${info.event.start && info.event.end ? formatTimeRange(info.event.start, info.event.end) : ''}, ${ep.projectName}`,
              );
            }
          }}
          select={(info) => {
            onCreateBlock?.({ start: info.start.toISOString(), end: info.end.toISOString() });
            ref.current?.getApi().unselect();
          }}
          eventClick={(info) => {
            const ep = info.event.extendedProps as Partial<LaneEventProps> & { summary?: DaySummary };
            if (ep.summary) {
              onDateChange(ep.summary.date);
              onViewChange('day');
              return;
            }
            const parsed = parseEventId(info.event.id);
            if (parsed) onSegmentClick?.(parsed as SegmentRef);
          }}
          eventDrop={(info) => void handleChange('move', info)}
          eventResize={(info) => void handleChange('resize', info)}
        />
      </div>

      <div className="border-t border-border px-4 py-2">
        <TimelineLegend />
      </div>
    </section>
  );
}

/** `data-testid` contract (worktree/qa/SELECTORS.md) on a mounted timeline event. */
function setLaneTestIds(el: HTMLElement, p: LaneEventProps) {
  const set = (k: string, v: string | undefined) =>
    v === undefined ? el.removeAttribute(k) : el.setAttribute(k, v);
  if (p.lane === 'recorded') {
    set('data-testid', 'recorded-segment');
    set('data-source', p.source);
  } else if (p.lane === 'ghost') {
    set('data-testid', 'ghost-block');
    set('data-op', p.ghostChange === 'add' ? 'create' : p.ghostChange === 'remove' ? 'delete' : 'move');
  } else {
    set('data-testid', 'plan-block');
    set('data-kind', p.kind);
    set('data-locked', p.locked || p.protectedBlock ? 'true' : 'false');
    set('data-superseded', p.lane === 'superseded' ? 'true' : undefined);
  }
  set('data-id', p.refId);
  set('data-project', p.projectId ?? '');
}
