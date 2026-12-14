import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlarmClock, CalendarClock, Play, X } from 'lucide-react';
import { Button } from '../../components';
import { ProjectDot } from '../../components/common/ProjectChip';
import { Toaster, toast } from '../../components/toast';
import { findProject } from '../../lib/projects';
import { run } from '../../lib/ani';
import { useCommandQuery } from '../../lib/query';
import { usePendingCheckin } from '../../hooks/checkins';
import { runOptional, useCurrentSession, useProjectRefs, useTimeFormat } from '../../hooks/sessions';
import { CheckinForm } from './CheckinForm';

/**
 * Quick Check-in mini window (360×220, always on top), rendered at #/mini/checkin?…
 * DECISIONS §1: opened for every check-in (plain notification + this window, unsigned build).
 * DECISIONS §17: for block reminders (?reason=block_start_soon|block_ended&blockId=…) it offers
 * Start now / Snooze 10m / Reschedule. A pending check-in always wins over a reminder.
 */
export default function QuickCheckin() {
  const [params] = useSearchParams();
  const pending = usePendingCheckin();
  const time = useTimeFormat();
  const close = () => void run('close_quick_checkin', {});
  const checkin = pending.data?.checkin ?? null;
  const blockId = params.get('blockId');

  return (
    <div
      className="flex h-screen w-screen flex-col overflow-hidden bg-surface text-foreground"
      data-testid="quick-checkin"
      data-checkin-id={checkin?.id ?? ''}
      data-catch-up={checkin?.catchUp ? 'true' : 'false'}
    >
      <header className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border pr-1 pl-3 [-webkit-app-region:drag]">
        {checkin ? (
          <span className="flex min-w-0 items-center gap-2 text-xs">
            <span className="font-semibold">
              {checkin.catchUp ? 'Catch-up check-in' : `Check-in ${time(checkin.dueAt)}`}
            </span>
            <span
              className="tabular text-faint-foreground"
              data-testid="quick-checkin-period"
              data-start={checkin.periodStart}
              data-end={checkin.periodEnd}
            >
              {time(checkin.periodStart)}–{time(checkin.periodEnd)}
            </span>
          </span>
        ) : (
          <span className="text-xs font-semibold">{blockId ? 'Reminder' : 'Quick check-in'}</span>
        )}
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Close"
          className="[-webkit-app-region:no-drag]"
          onClick={close}
        >
          <X />
        </Button>
      </header>
      <main className="flex-1 overflow-y-auto px-3 py-2 [-webkit-app-region:no-drag]">
        {pending.isLoading ? null : checkin ? (
          <CheckinForm checkin={checkin} compact />
        ) : blockId ? (
          <ReminderView
            blockId={blockId}
            nextBlockId={params.get('nextBlockId')}
            reason={params.get('reason')}
            onClose={close}
          />
        ) : (
          <IdleView />
        )}
      </main>
      <Toaster />
    </div>
  );
}

const RESCHEDULE = [
  { label: '+30 min', ms: 30 * 60_000 },
  { label: '+1 hour', ms: 3600_000 },
  { label: 'Tomorrow', ms: 24 * 3600_000 },
];

function ReminderView({
  blockId,
  nextBlockId,
  reason,
  onClose,
}: {
  blockId: string;
  nextBlockId: string | null;
  reason: string | null;
  onClose: () => void;
}) {
  const projects = useProjectRefs();
  const time = useTimeFormat();
  const ctx = useCommandQuery(
    'get_reminder_context',
    { blockId, ...(nextBlockId && nextBlockId !== blockId ? { nextBlockId } : {}) },
    { entities: ['plan_blocks'] },
  );
  const [picking, setPicking] = useState(false);
  const b = ctx.data?.block;
  if (ctx.isError)
    return <p className="text-sm text-muted-foreground">That block is no longer in the plan.</p>;
  if (!b) return null;
  const p = findProject(projects, b.projectId);

  const startNow = async () => {
    try {
      await run('start_session', {
        ...(b.taskId ? { taskId: b.taskId } : {}),
        ...(b.projectId ? { projectId: b.projectId } : {}),
        label: b.title,
      });
      onClose();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };
  // snooze_block / reschedule_block belong to the plan domain (called by name).
  const optional = async (name: string, input: unknown, done: string) => {
    const res = await runOptional(name, input);
    if (res.ok) {
      toast(done, 'success');
      onClose();
    } else toast(res.error.code === 'unknown_command' ? 'Not available yet.' : res.error.message, 'error');
  };
  const reschedule = (ms: number) =>
    void optional(
      'reschedule_block',
      {
        id: b.id,
        startAt: new Date(Date.parse(b.startAt) + ms).toISOString(),
        endAt: new Date(Date.parse(b.endAt) + ms).toISOString(),
      },
      'Block rescheduled',
    );

  return (
    <div
      className="flex h-full flex-col gap-2"
      data-testid="block-reminder"
      data-block-id={b.id}
      data-reason={reason ?? ''}
    >
      <p className="text-[11px] text-faint-foreground">
        {reason === 'block_ended' ? 'Up next' : 'Starting soon'}
      </p>
      <div className="flex items-center gap-2">
        <ProjectDot colorKey={p?.colorKey ?? 'unknown'} />
        <span className="truncate font-semibold">{b.title}</span>
      </div>
      <p className="tabular text-xs text-muted-foreground">
        {time(b.startAt)}–{time(b.endAt)}
        {p ? ` · ${p.name}` : ''}
      </p>
      {picking ? (
        <div className="mt-auto flex flex-wrap gap-1.5">
          <Button
            size="xs"
            variant="secondary"
            data-testid="reminder-next-free"
            onClick={() => void optional('reschedule_block', { id: b.id }, 'Moved to the next free slot')}
          >
            Next free slot
          </Button>
          {RESCHEDULE.map((r) => (
            <Button key={r.label} size="xs" variant="secondary" onClick={() => reschedule(r.ms)}>
              {r.label}
            </Button>
          ))}
          <Button size="xs" variant="ghost" onClick={() => setPicking(false)}>
            Back
          </Button>
        </div>
      ) : (
        <div className="mt-auto flex flex-wrap gap-1.5">
          <Button size="sm" data-testid="reminder-start" onClick={() => void startNow()}>
            <Play /> Start now
          </Button>
          <Button
            size="sm"
            variant="secondary"
            data-testid="reminder-snooze"
            onClick={() => void optional('snooze_block', { id: b.id, minutes: 10 }, 'Snoozed for 10 minutes')}
          >
            <AlarmClock /> Snooze 10m
          </Button>
          <Button
            size="sm"
            variant="secondary"
            data-testid="reminder-reschedule"
            disabled={b.locked}
            title={b.locked ? 'Fixed and protected blocks are moved from the Timeline' : undefined}
            onClick={() => setPicking(true)}
          >
            <CalendarClock /> Reschedule
          </Button>
        </div>
      )}
    </div>
  );
}

function IdleView() {
  const cur = useCurrentSession();
  const s = cur.data?.session;
  return (
    <p className="text-sm text-muted-foreground">
      {s ? `${s.state === 'running' ? 'Recording' : 'Paused'}: ${s.title}` : 'No check-in is waiting.'}
    </p>
  );
}
