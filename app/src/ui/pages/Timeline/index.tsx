import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarRange, LayoutTemplate } from 'lucide-react';
import type { CommandInput, CommandOutput } from '@shared/commands';
import { TwoLaneTimeline } from '../../components/timeline';
import { Button } from '../../components/ui/button';
import { toast } from '../../components/toast';
import { useDayPlan, useRecordedIntervals } from '../../hooks/plan';
import { usePreference } from '../../hooks/preferences';
import { useProjects } from '../../hooks/projects';
import { runResult } from '../../lib/ani';
import { toProjectRef } from '../../lib/projectRefs';
import type { PlanBlockVM, RecordedSegmentVM, ScheduleProposalVM, SegmentRef } from '../../types';
import { useConfirm } from './ConfirmDialog';
import { rangeFor, todayIn } from './dates';
import { DetailPanel, type BlockAction } from './DetailPanel';
import { NewBlockDialog } from './NewBlockDialog';
import { ProposalPanel } from './ProposalPanel';
import { TemplatesDialog } from './TemplatesDialog';
import { useTimelineStore, type Proposal } from './store';
import { TimelineHeaderExtras } from './review/TimelineHeaderExtras';

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
type LockedCommand = 'move_block' | 'update_block' | 'delete_block' | 'reschedule_block' | 'apply_schedule';

function toGhosts(p: Proposal): ScheduleProposalVM {
  return {
    id: p.proposalId,
    summary: p.summary,
    blocks: [
      ...p.created.map((c) => ({
        id: c.ref,
        change: 'add' as const,
        title: c.title,
        projectId: c.projectId,
        start: c.startAt,
        end: c.endAt,
        kind: c.kind,
        protected: c.protected,
      })),
      ...p.moved.map((m) => ({
        id: m.id,
        change: 'move' as const,
        replacesId: m.id,
        title: m.after.title,
        projectId: m.after.projectId,
        start: m.after.startAt,
        end: m.after.endAt,
        kind: m.after.kind,
        protected: m.after.protected,
      })),
      ...p.deleted.map((d) => ({
        id: d.id,
        change: 'remove' as const,
        replacesId: d.id,
        title: d.title,
        projectId: d.projectId,
        start: d.startAt,
        end: d.endAt,
        kind: d.kind,
        protected: d.protected,
      })),
    ],
  };
}

/** Timeline — plan vs recorded lanes, day/week/month (SPEC §12.4). Owned by the plan domain. */
export default function TimelinePage() {
  const tz = usePreference('work.timezone');
  const hours = usePreference('work.hours');
  const careerTarget = usePreference('allocation.career_target') ?? 0.6;
  const s = useTimelineStore();
  const date = s.date ?? todayIn(tz);
  const range = rangeFor(s.view, date);

  const plan = useDayPlan({ date: range.start, days: range.days, includeSuperseded: s.showOriginal });
  const rec = useRecordedIntervals(plan.data ? { from: plan.data.from, to: plan.data.to } : null);
  const projectsQ = useProjects();
  const projects = useMemo(() => (projectsQ.data ?? []).map(toProjectRef), [projectsQ.data]);

  const [newRange, setNewRange] = useState<{ start: string; end: string } | null>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmNode, confirm] = useConfirm();

  const planBlocks: PlanBlockVM[] = useMemo(
    () =>
      (plan.data?.blocks ?? []).map((b) => ({
        id: b.id,
        title: b.title,
        projectId: b.projectId,
        start: b.startAt,
        end: b.endAt,
        kind: b.kind,
        protected: b.protected,
        calendarSource: b.calendarSource,
        taskId: b.taskId ?? undefined,
      })),
    [plan.data],
  );
  const superseded: PlanBlockVM[] = useMemo(
    () =>
      (plan.data?.superseded ?? []).map((b) => ({
        id: b.id,
        title: b.title,
        projectId: b.projectId,
        start: b.startAt,
        end: b.endAt,
        kind: b.kind,
        protected: b.protected,
      })),
    [plan.data],
  );
  const recorded: RecordedSegmentVM[] = useMemo(
    () =>
      (rec.data?.intervals ?? []).map((i) => ({
        id: i.id,
        label: i.label ?? projects.find((p) => p.id === i.projectId)?.name ?? 'Recorded',
        projectId: i.projectId,
        start: i.startAt,
        end: i.endAt,
        source: i.source,
        isWork: i.isWork,
      })),
    [rec.data, projects],
  );
  const ghosts = useMemo(() => (s.proposal ? toGhosts(s.proposal) : null), [s.proposal]);

  const workingHours = useMemo(() => {
    if (!hours) return undefined;
    const days = DAY_KEYS.map((k, i) => [i, hours[k]] as const).filter(([, h]) => !!h);
    if (!days.length) return undefined;
    const starts = days.map(([, h]) => h!.start).sort();
    const ends = days.map(([, h]) => h!.end).sort();
    return { daysOfWeek: days.map(([i]) => i), startTime: starts[0]!, endTime: ends[ends.length - 1]! };
  }, [hours]);

  const select = s.select;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') select(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [select]);

  /** Run a plan command; when it hits a fixed/protected block, ask the user and retry with confirmLocked. */
  const runLocked = useCallback(
    async <K extends LockedCommand>(name: K, input: CommandInput<K>): Promise<CommandOutput<K> | null> => {
      let res = await runResult(name, input);
      if (!res.ok && res.error.code === 'confirmation_required' && res.error.field === 'confirmLocked') {
        const ok = await confirm({
          title: 'Change a locked block?',
          body: `${res.error.message.replace(/ Confirm to change a locked block\.$/, '')} The AI never moves fixed or protected blocks; you can.`,
          ok: 'Change it',
        });
        if (!ok) return null;
        res = await runResult(name, { ...(input as object), confirmLocked: true } as CommandInput<K>);
      }
      if (!res.ok) {
        toast(res.error.message, 'error');
        return null;
      }
      return res.data;
    },
    [confirm],
  );

  const { setProposal, setView, view } = s;
  const propose = useCallback(
    async (input: CommandInput<'propose_schedule'>, emptyMessage?: string) => {
      const res = await runResult('propose_schedule', input);
      if (!res.ok) return toast(res.error.message, 'error');
      if (res.data.changeCount === 0 && !res.data.errors.length) {
        const noTemplate = res.data.template && res.data.template.days.every((d) => !d.templateId);
        if (noTemplate) {
          toast('No day template for that day yet. Set one up first.');
          setTemplatesOpen(true);
        } else toast(emptyMessage ?? 'Nothing to change: that time is already planned.');
        return;
      }
      setProposal(res.data, 'user');
      if (view === 'month') setView('week');
    },
    [setProposal, setView, view],
  );

  const fill = (scope: 'day' | 'week') =>
    void propose(
      { date: scope === 'week' ? range.start : date, scope },
      'Nothing to fill: the free time is already planned.',
    );

  const planMyDay = async () => {
    setBusy(true);
    try {
      // The AI planner (inbox/AI domain) calls propose_schedule, which arrives here as `plan:proposal`.
      const res = await window.ani.run('plan_my_day', { date });
      if (!res.ok && res.error.code === 'unknown_command') {
        toast('AI planning is not available yet, so this shows your day template.');
        await propose({ date, scope: 'day' });
      } else if (!res.ok) toast(res.error.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    const p = s.proposal;
    if (!p) return;
    const confirmable = p.errors.some((e) => e.code === 'locked' && e.confirmable);
    if (confirmable) {
      const ok = await confirm({
        title: 'Change locked blocks?',
        body: 'This proposal changes fixed or protected blocks.',
        ok: 'Apply',
      });
      if (!ok) return;
    }
    setBusy(true);
    const out = await runLocked('apply_schedule', {
      ...p.apply,
      ...(confirmable ? { confirmLocked: true } : {}),
    });
    setBusy(false);
    if (!out) return;
    setProposal(null);
    toast(`Applied ${out.changeCount} change${out.changeCount === 1 ? '' : 's'} · ⌘Z to undo`, 'success');
    if (out.careerShare?.warning) toast(out.careerShare.warning, 'info');
  };

  const dropProblems = async () => {
    const p = s.proposal;
    if (!p) return;
    const bad = new Set(p.errors.filter((e) => !(e.code === 'locked' && e.confirmable)).map((e) => e.ref));
    const upserts = p.apply.upserts.filter((u, i) => !bad.has(u.id ?? `new:${i}`));
    const deletes = p.apply.deletes.filter((id) => !bad.has(id));
    if (!upserts.length && !deletes.length) return setProposal(null);
    await propose({ upserts, deletes, reason: p.apply.reason });
  };

  const onBlockChange = async (c: { id: string; start: string; end: string }) => {
    const out = await runLocked('move_block', { id: c.id, startAt: c.start, endAt: c.end });
    if (!out) return false;
    if (s.selected?.id === c.id) select({ lane: 'plan', id: out.id });
    return true;
  };

  const onAction = async (a: BlockAction) => {
    if (a.kind === 'snooze') {
      const r = await runResult('snooze_block', { id: a.id });
      if (r.ok) toast('Reminder snoozed for 10 minutes', 'success');
      else toast(r.error.message, 'error');
    } else if (a.kind === 'reschedule') {
      const out = await runLocked('reschedule_block', { id: a.id });
      if (out) {
        select({ lane: 'plan', id: out.id });
        toast(`Moved to ${out.localDate} ${out.localStart}`, 'success');
      }
    } else if (a.kind === 'delete') {
      const ok = await confirm({
        title: `Remove "${a.title}"?`,
        body: a.locked ? 'It is fixed or protected. You can undo with ⌘Z.' : 'You can undo with ⌘Z.',
        ok: 'Remove',
      });
      if (!ok) return;
      const out = await runLocked('delete_block', { id: a.id, ...(a.locked ? { confirmLocked: true } : {}) });
      if (out) select(null);
    } else {
      const out = await runLocked('update_block', { id: a.id, title: a.title });
      if (out) select({ lane: 'plan', id: out.id });
    }
  };

  const share = plan.data?.careerShare;
  return (
    <div className="mx-auto flex max-w-[1400px] flex-col gap-4 px-3 py-4 sm:px-6 sm:py-6">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 max-sm:px-1">
        <h1 className="text-xl font-semibold tracking-tight" data-testid="page-title">
          Timeline
        </h1>
        {plan.data && share && (
          <p
            className="text-xs text-muted-foreground tabular max-sm:order-last max-sm:w-full"
            data-testid="timeline-planned-share"
            data-value={share.share === null ? '' : (share.share * 100).toFixed(2)}
          >
            Planned {Math.round(plan.data.totals.plannedWorkMin / 6) / 10} h · career{' '}
            {share.share === null ? '—' : `${Math.round(share.share * 100)}%`} (target{' '}
            {Math.round(careerTarget * 100)}%)
          </p>
        )}
        <TimelineHeaderExtras period={s.view === 'day' ? 'day' : 'week'} />
      </div>

      {s.proposal && (
        <div className="overflow-hidden rounded-xl border border-ai/25">
          <ProposalPanel
            proposal={s.proposal}
            actor={s.proposalActor}
            projects={projects}
            applying={busy}
            onApply={() => void apply()}
            onDiscard={() => setProposal(null)}
            onDropProblems={() => void dropProblems()}
          />
        </div>
      )}

      <TwoLaneTimeline
        view={s.view}
        date={date}
        onViewChange={setView}
        onDateChange={s.setDate}
        projects={projects}
        planBlocks={planBlocks}
        recorded={recorded}
        superseded={superseded}
        showOriginal={s.showOriginal}
        onShowOriginalChange={s.setShowOriginal}
        proposal={ghosts}
        renderProposalBar={() => null}
        onPlanMyDay={() => void planMyDay()}
        planning={busy}
        onCreateBlock={setNewRange}
        onBlockChange={onBlockChange}
        allowLockedDrag
        onSegmentClick={(ref: SegmentRef) => select(ref)}
        workingHours={workingHours}
        timeZone={tz}
        height={720}
        toolbarExtra={
          <>
            <Button size="sm" variant="secondary" onClick={() => fill('day')} data-testid="timeline-fill-day">
              <CalendarRange /> Fill my day
            </Button>
            <Button size="sm" variant="ghost" onClick={() => fill('week')} data-testid="timeline-fill-week">
              Fill my week
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Day templates"
              title="Day templates"
              onClick={() => setTemplatesOpen(true)}
              className="max-sm:-order-2 max-sm:ml-auto"
              data-testid="timeline-templates"
            >
              <LayoutTemplate />
            </Button>
          </>
        }
      />

      {s.selected && (
        <DetailPanel
          selected={s.selected}
          projects={projects}
          timeZone={tz}
          planBlocks={plan.data?.blocks ?? []}
          intervals={rec.data?.intervals ?? []}
          onClose={() => select(null)}
          onAction={(a) => void onAction(a)}
          onSelect={select}
        />
      )}
      <NewBlockDialog range={newRange} projects={projects} timeZone={tz} onClose={() => setNewRange(null)} />
      <TemplatesDialog
        open={templatesOpen}
        onOpenChange={setTemplatesOpen}
        projects={projects}
        careerTarget={careerTarget}
      />
      {confirmNode}
    </div>
  );
}
