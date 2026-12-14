import { useId, useMemo, useState } from 'react';
import { AlertCircle, Plus, Scissors, Trash2 } from 'lucide-react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { ProjectDot } from '../common/ProjectChip';
import { findProject } from '../../lib/projects';
import { formatMinutes, formatTimeRange } from '../../lib/format';
import { cn } from '../../lib/utils';
import type { CorrectionInterval, ProjectRef, TaskOption } from '../../types';
import { fromTimeInput, newKey, splitInterval, toTimeInput, validateIntervals } from './correction';

const NO_TASK = '__none__';
const BREAK = '__break__';

export interface CorrectFormProps {
  periodStart: string;
  periodEnd: string;
  projects: ProjectRef[];
  tasks: TaskOption[];
  /** Pre-fill (e.g. from planned block + timer). Defaults to one interval covering the period. */
  initialIntervals?: CorrectionInterval[];
  /** Unassigned minutes are written as source=unknown by the command layer. */
  onSubmit: (intervals: CorrectionInterval[]) => void;
  onCancel: () => void;
  className?: string;
}

/** Proportional preview of the period: coloured intervals, hatched gaps. */
function PeriodPreview({
  periodStart,
  periodEnd,
  intervals,
  projects,
}: {
  periodStart: string;
  periodEnd: string;
  intervals: CorrectionInterval[];
  projects: ProjectRef[];
}) {
  const ps = Date.parse(periodStart);
  const total = Math.max(1, Date.parse(periodEnd) - ps);
  return (
    <div className="src-unknown relative h-6 overflow-hidden rounded-md" aria-hidden>
      {intervals.map((iv) => {
        const left = ((Date.parse(iv.start) - ps) / total) * 100;
        const width = ((Date.parse(iv.end) - Date.parse(iv.start)) / total) * 100;
        const p = findProject(projects, iv.projectId);
        if (width <= 0) return null;
        return (
          <div
            key={iv.key}
            data-project={iv.isWork ? (p?.colorKey ?? 'unknown') : 'unknown'}
            className={cn(
              'absolute inset-y-0 border-r-2 border-surface',
              iv.isWork ? 'src-confirmed' : 'bg-surface-3',
            )}
            style={{ left: `${left}%`, width: `${width}%` }}
          />
        );
      })}
    </div>
  );
}

export function CorrectForm({
  periodStart,
  periodEnd,
  projects,
  tasks,
  initialIntervals,
  onSubmit,
  onCancel,
  className,
}: CorrectFormProps) {
  const formId = useId();
  const [intervals, setIntervals] = useState<CorrectionInterval[]>(
    () =>
      initialIntervals ?? [
        {
          key: newKey(),
          start: periodStart,
          end: periodEnd,
          projectId: null,
          taskId: null,
          label: '',
          isWork: true,
        },
      ],
  );
  const summary = useMemo(
    () => validateIntervals(periodStart, periodEnd, intervals),
    [periodStart, periodEnd, intervals],
  );
  const issuesByKey = new Map(summary.issues.filter((i) => i.key).map((i) => [i.key!, i.message]));

  const update = (key: string, patch: Partial<CorrectionInterval>) =>
    setIntervals((list) => list.map((iv) => (iv.key === key ? { ...iv, ...patch } : iv)));

  const addAfterLast = () =>
    setIntervals((list) => {
      const last = [...list].sort((a, b) => Date.parse(a.end) - Date.parse(b.end)).at(-1);
      const start = last ? last.end : periodStart;
      if (Date.parse(start) >= Date.parse(periodEnd)) return splitInterval(list, last!.key);
      return [
        ...list,
        { key: newKey(), start, end: periodEnd, projectId: null, taskId: null, label: '', isWork: true },
      ];
    });

  const canSave = summary.issues.length === 0 && intervals.length > 0;

  return (
    <form
      aria-label="Correct check-in"
      className={cn('flex flex-col gap-4', className)}
      onSubmit={(e) => {
        e.preventDefault();
        if (canSave) onSubmit([...intervals].sort((a, b) => Date.parse(a.start) - Date.parse(b.start)));
      }}
    >
      <div className="flex items-baseline justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">
            What happened {formatTimeRange(new Date(periodStart), new Date(periodEnd))}?
          </h3>
          <p className="text-xs text-muted-foreground">Split the period and pick a project for each part.</p>
        </div>
        <span className="tabular text-xs text-muted-foreground">
          {formatMinutes(summary.assignedMin)} of {formatMinutes(summary.totalMin)}
        </span>
      </div>

      <PeriodPreview
        periodStart={periodStart}
        periodEnd={periodEnd}
        intervals={intervals}
        projects={projects}
      />

      <ol className="flex flex-col gap-2">
        {intervals.map((iv, idx) => {
          const err = issuesByKey.get(iv.key);
          const projectTasks = tasks.filter((t) => t.projectId === iv.projectId);
          const rowLabel = `Interval ${idx + 1}`;
          return (
            <li
              key={iv.key}
              className="rounded-lg border border-border bg-surface-2/50 p-2.5"
              aria-label={rowLabel}
            >
              <div className="grid grid-cols-[auto_auto_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2">
                <Input
                  type="time"
                  step={300}
                  aria-label={`${rowLabel} start`}
                  className="h-8 w-[5.5rem] px-2 tabular"
                  value={toTimeInput(iv.start)}
                  onChange={(e) =>
                    e.target.value && update(iv.key, { start: fromTimeInput(periodStart, e.target.value) })
                  }
                  aria-invalid={!!err}
                />
                <Input
                  type="time"
                  step={300}
                  aria-label={`${rowLabel} end`}
                  className="h-8 w-[5.5rem] px-2 tabular"
                  value={toTimeInput(iv.end)}
                  onChange={(e) =>
                    e.target.value && update(iv.key, { end: fromTimeInput(periodStart, e.target.value) })
                  }
                  aria-invalid={!!err}
                />
                <Select
                  value={iv.isWork ? (iv.projectId ?? undefined) : BREAK}
                  onValueChange={(v) =>
                    v === BREAK
                      ? update(iv.key, { isWork: false, projectId: null, taskId: null })
                      : update(iv.key, { isWork: true, projectId: v, taskId: null })
                  }
                >
                  <SelectTrigger className="h-8" aria-label={`${rowLabel} project`}>
                    <SelectValue placeholder="Project…" />
                  </SelectTrigger>
                  <SelectContent>
                    {projects.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        <span className="flex items-center gap-2">
                          <ProjectDot colorKey={p.colorKey} /> {p.name}
                        </span>
                      </SelectItem>
                    ))}
                    <SelectItem value={BREAK}>
                      <span className="flex items-center gap-2">
                        <ProjectDot colorKey="unknown" /> Break / not work
                      </span>
                    </SelectItem>
                  </SelectContent>
                </Select>
                <Select
                  value={iv.taskId ?? NO_TASK}
                  onValueChange={(v) => update(iv.key, { taskId: v === NO_TASK ? null : v })}
                  disabled={!iv.isWork || !iv.projectId}
                >
                  <SelectTrigger className="h-8" aria-label={`${rowLabel} task`}>
                    <SelectValue placeholder="Task…" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_TASK}>No specific task</SelectItem>
                    {projectTasks.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div className="flex items-center">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Split ${rowLabel.toLowerCase()}`}
                    title="Split in two"
                    onClick={() => setIntervals((l) => splitInterval(l, iv.key))}
                  >
                    <Scissors />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Remove ${rowLabel.toLowerCase()}`}
                    disabled={intervals.length === 1}
                    onClick={() => setIntervals((l) => l.filter((x) => x.key !== iv.key))}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </div>
              <Input
                className="mt-2 h-8 text-[13px]"
                placeholder="Note (optional) — e.g. recruiter call ran long"
                aria-label={`${rowLabel} note`}
                value={iv.label}
                onChange={(e) => update(iv.key, { label: e.target.value })}
              />
              {err ? (
                <p
                  className="mt-1.5 flex items-center gap-1 text-xs text-danger"
                  id={`${formId}-${iv.key}-err`}
                >
                  <AlertCircle className="size-3" /> {err}
                </p>
              ) : null}
            </li>
          );
        })}
      </ol>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button size="sm" variant="ghost" onClick={addAfterLast}>
          <Plus /> Add interval
        </Button>
        {summary.unassignedMin > 0 ? (
          <span className="text-xs text-muted-foreground">
            {formatMinutes(summary.unassignedMin)} left will be saved as unknown.
          </span>
        ) : null}
      </div>

      <div className="flex justify-end gap-2 border-t border-border pt-3">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!canSave}>
          Save correction
        </Button>
      </div>
    </form>
  );
}
