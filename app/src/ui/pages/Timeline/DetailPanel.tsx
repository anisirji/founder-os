import { useState } from 'react';
import { Clock, Lock, Shield, Trash2, X } from 'lucide-react';
import type { CommandOutput } from '@shared/commands';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { ProjectChip } from '../../components/common/ProjectChip';
import { useBlockHistory, useRecordedIntervals } from '../../hooks/plan';
import type { ProjectRef, SegmentRef } from '../../types';
import { dayLabel, hhmm, minutes } from './dates';

type Interval = CommandOutput<'list_activity'>['intervals'][number];
type Block = CommandOutput<'get_day_plan'>['blocks'][number];

export type BlockAction =
  | { kind: 'snooze'; id: string }
  | { kind: 'reschedule'; id: string }
  | { kind: 'delete'; id: string; title: string; locked: boolean }
  | { kind: 'rename'; id: string; title: string; locked: boolean };

const FIELD_LABEL: Record<string, string> = {
  startAt: 'start',
  endAt: 'end',
  supersededBy: 'replaced by a new version',
  deletedAt: 'removed',
  snoozedUntil: 'reminder snoozed',
  projectId: 'project',
  taskId: 'task',
  protected: 'protected',
};

/** Drawer opened by clicking a timeline segment: what was planned, recorded and why (SPEC §12.4). */
export function DetailPanel({
  selected,
  projects,
  timeZone,
  planBlocks,
  intervals,
  onClose,
  onAction,
  onSelect,
}: {
  selected: SegmentRef;
  projects: ProjectRef[];
  timeZone?: string;
  planBlocks: Block[];
  intervals: Interval[];
  onClose: () => void;
  onAction: (a: BlockAction) => void;
  onSelect: (ref: SegmentRef) => void;
}) {
  return (
    <aside
      data-testid="segment-detail"
      data-lane={selected.lane}
      data-id={selected.id}
      className="fixed top-12 right-0 bottom-0 z-40 flex w-[380px] max-w-full flex-col gap-4 overflow-y-auto border-l border-border bg-surface p-5 shadow-xl max-sm:top-auto max-sm:left-0 max-sm:z-50 max-sm:max-h-[75dvh] max-sm:w-full max-sm:rounded-t-2xl max-sm:border-t max-sm:border-l-0 max-sm:pb-[max(1.25rem,env(safe-area-inset-bottom))]"
      aria-label="Segment details"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold tracking-tight text-muted-foreground uppercase">
          {selected.lane === 'recorded' ? 'Recorded' : selected.lane === 'ghost' ? 'Proposed' : 'Planned'}
        </h2>
        <Button size="icon-sm" variant="ghost" aria-label="Close details" onClick={onClose}>
          <X />
        </Button>
      </div>
      {selected.lane === 'recorded' ? (
        <RecordedDetail
          interval={intervals.find((i) => i.id === selected.id)}
          planBlocks={planBlocks}
          projects={projects}
          timeZone={timeZone}
          onSelect={onSelect}
        />
      ) : selected.lane === 'ghost' ? (
        <p className="text-sm text-muted-foreground">
          This block is part of the pending proposal. Apply or discard it in the bar above the timeline.
        </p>
      ) : (
        <BlockDetail
          id={selected.id}
          projects={projects}
          timeZone={timeZone}
          onAction={onAction}
          onSelect={onSelect}
        />
      )}
    </aside>
  );
}

function BlockDetail({
  id,
  projects,
  timeZone,
  onAction,
  onSelect,
}: {
  id: string;
  projects: ProjectRef[];
  timeZone?: string;
  onAction: (a: BlockAction) => void;
  onSelect: (ref: SegmentRef) => void;
}) {
  const q = useBlockHistory(id);
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!q.data) return <p className="text-sm text-danger">{q.error?.message ?? 'Block not found'}</p>;
  const { block: b, versions, revisions, changes, task, currentId } = q.data;
  const isCurrent = currentId === b.id;
  const locked = b.kind === 'fixed' || b.protected;
  const revById = new Map(revisions.map((r) => [r.id, r]));
  return (
    <>
      <section className="grid gap-2">
        {isCurrent ? (
          <TitleForm
            key={`${b.id}:${b.title}`}
            initial={b.title}
            onSave={(title) => onAction({ kind: 'rename', id: b.id, title, locked })}
          />
        ) : (
          <p className="text-base font-medium line-through decoration-faint-foreground">{b.title}</p>
        )}
        <p className="text-sm text-muted-foreground tabular">
          {dayLabel(b.startAt, timeZone)} · {hhmm(b.startAt, timeZone)}–{hhmm(b.endAt, timeZone)} (
          {minutes(b.startAt, b.endAt)} min)
        </p>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <ProjectChip projects={projects} projectId={b.projectId} />
          <span className="rounded border border-border px-1.5 py-0.5">{b.kind}</span>
          {b.kind === 'fixed' && (
            <span className="flex items-center gap-1">
              <Lock className="size-3" /> fixed
            </span>
          )}
          {b.protected && (
            <span className="flex items-center gap-1">
              <Shield className="size-3" /> protected
            </span>
          )}
          {b.calendarSource === 'google' && <span>Google Calendar</span>}
          {b.snoozedUntil && (
            <span className="flex items-center gap-1">
              <Clock className="size-3" /> reminder snoozed until {hhmm(b.snoozedUntil, timeZone)}
            </span>
          )}
        </div>
        {task && (
          <p className="text-sm">
            Task: <span className="font-medium">{task.title}</span>{' '}
            <span className="text-xs text-muted-foreground">({task.status})</span>
          </p>
        )}
        {!isCurrent && (
          <p className="text-xs text-muted-foreground">
            {b.deletedAt ? 'Removed from the plan.' : 'An earlier version (original plan).'}{' '}
            {currentId && (
              <button
                type="button"
                className="underline underline-offset-2"
                onClick={() => onSelect({ lane: 'plan', id: currentId })}
              >
                Show current version
              </button>
            )}
          </p>
        )}
        {isCurrent && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onAction({ kind: 'snooze', id: b.id })}
              data-testid="block-snooze"
            >
              Snooze 10m
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onAction({ kind: 'reschedule', id: b.id })}
              data-testid="block-reschedule"
            >
              Reschedule
            </Button>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => onAction({ kind: 'delete', id: b.id, title: b.title, locked })}
              data-testid="block-delete"
            >
              <Trash2 /> Remove
            </Button>
          </div>
        )}
      </section>

      {versions.length > 1 && (
        <section className="grid gap-1.5" data-testid="segment-detail-versions">
          <h3 className="text-xs font-medium text-muted-foreground uppercase">Versions</h3>
          <ol className="grid gap-1 text-sm">
            {versions.map((v, i) => {
              const rev = v.revisionId ? revById.get(v.revisionId) : undefined;
              return (
                <li key={v.id}>
                  <button
                    type="button"
                    onClick={() => onSelect({ lane: v.id === currentId ? 'plan' : 'superseded', id: v.id })}
                    className="w-full rounded px-1.5 py-1 text-left hover:bg-accent"
                    aria-current={v.id === b.id}
                  >
                    <span className="tabular">
                      {i === 0 ? 'Original' : `v${i + 1}`} · {hhmm(v.startAt, timeZone)}–
                      {hhmm(v.endAt, timeZone)}
                    </span>
                    {v.title !== versions[0]!.title && (
                      <span className="text-muted-foreground"> · {v.title}</span>
                    )}
                    {rev && (
                      <span className="block text-xs text-muted-foreground">
                        {rev.actor}
                        {rev.reason ? ` — ${rev.reason}` : ''}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      <section className="grid gap-1.5" data-testid="segment-detail-changelog">
        <h3 className="text-xs font-medium text-muted-foreground uppercase">Change log</h3>
        <ul className="grid gap-1 text-xs text-muted-foreground">
          {changes.map((c) => (
            <li key={c.id} className={c.undone ? 'line-through opacity-60' : ''}>
              <span className="tabular">
                {dayLabel(c.at, timeZone)} {hhmm(c.at, timeZone)}
              </span>{' '}
              · {c.actor} · {c.command.replace(/_/g, ' ')}
              {c.op === 'insert'
                ? ' (created)'
                : c.fields.length
                  ? ` (${c.fields.map((f) => FIELD_LABEL[f.field] ?? f.field).join(', ')})`
                  : ''}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function RecordedDetail({
  interval,
  planBlocks,
  projects,
  timeZone,
  onSelect,
}: {
  interval: Interval | undefined;
  planBlocks: Block[];
  projects: ProjectRef[];
  timeZone?: string;
  onSelect: (ref: SegmentRef) => void;
}) {
  const log = useRecordedIntervals(interval ? { from: interval.startAt, to: interval.endAt } : null, true);
  if (!interval) return <p className="text-sm text-muted-foreground">This record is no longer in view.</p>;
  const planned = planBlocks.filter(
    (b) =>
      Date.parse(b.startAt) < Date.parse(interval.endAt) &&
      Date.parse(b.endAt) > Date.parse(interval.startAt),
  );
  const changes = (log.data?.changes ?? []).filter((c) => c.entityId === interval.id);
  return (
    <>
      <section className="grid gap-2">
        <p className="text-base font-medium">
          {interval.source === 'unknown' ? 'Unknown' : (interval.label ?? 'Untitled')}
        </p>
        <p className="text-sm text-muted-foreground tabular">
          {dayLabel(interval.startAt, timeZone)} · {hhmm(interval.startAt, timeZone)}–
          {hhmm(interval.endAt, timeZone)} ({minutes(interval.startAt, interval.endAt)} min)
        </p>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <ProjectChip projects={projects} projectId={interval.projectId} />
          <span className="rounded border border-border px-1.5 py-0.5" data-testid="segment-detail-source">
            {interval.source}
          </span>
          {!interval.isWork && <span>not work</span>}
        </div>
        {interval.checkinText && (
          <blockquote
            className="border-l-2 border-border pl-3 text-sm"
            data-testid="segment-detail-checkin-text"
          >
            {interval.checkinText}
          </blockquote>
        )}
      </section>
      <section className="grid gap-1.5">
        <h3 className="text-xs font-medium text-muted-foreground uppercase">Planned at that time</h3>
        {planned.length ? (
          <ul className="grid gap-1 text-sm">
            {planned.map((b) => (
              <li key={b.id}>
                <button
                  type="button"
                  className="w-full rounded px-1.5 py-1 text-left hover:bg-accent"
                  onClick={() => onSelect({ lane: 'plan', id: b.id })}
                >
                  {b.title}{' '}
                  <span className="text-xs text-muted-foreground tabular">
                    {b.localStart}–{b.localEnd}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing was planned (off-plan time).</p>
        )}
      </section>
      <section className="grid gap-1.5" data-testid="segment-detail-changelog">
        <h3 className="text-xs font-medium text-muted-foreground uppercase">Change log</h3>
        <ul className="grid gap-1 text-xs text-muted-foreground">
          {changes.map((c, i) => (
            <li key={i}>
              <span className="tabular">
                {dayLabel(c.at, timeZone)} {hhmm(c.at, timeZone)}
              </span>{' '}
              · {c.actor} · {c.command.replace(/_/g, ' ')}
            </li>
          ))}
          {!changes.length && <li>No changes recorded.</li>}
        </ul>
      </section>
    </>
  );
}

function TitleForm({ initial, onSave }: { initial: string; onSave: (title: string) => void }) {
  const [title, setTitle] = useState(initial);
  const changed = title.trim() !== '' && title.trim() !== initial;
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (changed) onSave(title.trim());
      }}
    >
      <Input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Block title" />
      {changed && (
        <Button size="sm" type="submit">
          Save
        </Button>
      )}
    </form>
  );
}
