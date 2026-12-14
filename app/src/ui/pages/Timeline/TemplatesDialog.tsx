import { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Input, inputClass } from '../../components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog';
import { toast } from '../../components/toast';
import { useDayTemplates, useProjectMap, useSetDayTemplate, useSetProjectMap } from '../../hooks/plan';
import { cn } from '../../lib/utils';
import type { ProjectRef } from '../../types';

const DAYS = [
  [1, 'Mon'],
  [2, 'Tue'],
  [3, 'Wed'],
  [4, 'Thu'],
  [5, 'Fri'],
  [6, 'Sat'],
  [0, 'Sun'],
] as const;
const KINDS = ['flexible', 'fixed', 'meeting', 'break'] as const;

interface Row {
  start: string;
  end: string;
  title: string;
  projectId: string | null;
  kind: (typeof KINDS)[number];
  focusProjectSlot: boolean;
}

const toMin = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/** Day templates + weekly project map editor (DECISIONS §19). */
export function TemplatesDialog({
  open,
  onOpenChange,
  projects,
  careerTarget,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: ProjectRef[];
  careerTarget: number;
}) {
  const templates = useDayTemplates();
  const map = useProjectMap();
  const [weekday, setWeekday] = useState<number>(1);
  const tpl = templates.data?.find((t) => t.weekday === weekday);
  const entry = map.data?.find((m) => m.weekday === weekday);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl" data-testid="templates-dialog">
        <DialogHeader>
          <DialogTitle>Day templates</DialogTitle>
          <DialogDescription>
            "Fill my day / week" turns these into flexible blocks in free time. The delivery slot takes the
            day's focus project.
          </DialogDescription>
        </DialogHeader>
        <div role="tablist" aria-label="Weekday" className="flex gap-1">
          {DAYS.map(([d, label]) => (
            <button
              key={d}
              type="button"
              role="tab"
              aria-selected={weekday === d}
              data-testid={`template-day-${label.toLowerCase()}`}
              onClick={() => setWeekday(d)}
              className={cn(
                'h-7 rounded-md px-3 text-xs font-medium',
                weekday === d
                  ? 'bg-surface-3 text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {label}
              {!templates.data?.some((t) => t.weekday === d) && <span className="ml-1 opacity-50">·</span>}
            </button>
          ))}
        </div>
        <TemplateEditor
          key={`${weekday}:${tpl?.id ?? 'new'}:${tpl?.updatedAt ?? ''}`}
          weekday={weekday}
          tpl={tpl}
          entry={entry}
          projects={projects}
          careerTarget={careerTarget}
        />
      </DialogContent>
    </Dialog>
  );
}

type Template = NonNullable<ReturnType<typeof useDayTemplates>['data']>[number];
type MapEntry = NonNullable<ReturnType<typeof useProjectMap>['data']>[number];

function TemplateEditor({
  weekday,
  tpl,
  entry,
  projects,
  careerTarget,
}: {
  weekday: number;
  tpl: Template | undefined;
  entry: MapEntry | undefined;
  projects: ProjectRef[];
  careerTarget: number;
}) {
  const setTemplate = useSetDayTemplate();
  const setMap = useSetProjectMap();
  const [name, setName] = useState(tpl?.name ?? 'Workday');
  const [rows, setRows] = useState<Row[]>(() =>
    (tpl?.blocks ?? []).map((b) => ({
      start: b.start,
      end: b.end,
      title: b.title,
      projectId: b.projectId ?? null,
      kind: b.kind,
      focusProjectSlot: !!b.focusProjectSlot,
    })),
  );
  const [error, setError] = useState<string | null>(null);

  const career = useMemo(() => {
    const area = new Map(projects.map((p) => [p.id, p.area]));
    let work = 0;
    let car = 0;
    for (const r of rows) {
      if (r.kind === 'break') continue;
      const m = Math.max(0, toMin(r.end) - toMin(r.start));
      work += m;
      const pid = r.focusProjectSlot ? (entry?.projectId ?? null) : r.projectId;
      if (pid && area.get(pid) === 'career') car += m;
    }
    return { work, car, share: work ? car / work : null };
  }, [rows, projects, entry]);

  const save = (weekdays: number[]) =>
    setTemplate.mutate(
      {
        weekdays,
        name: name.trim() || 'Workday',
        blocks: rows.map((r) => ({ ...r, projectId: r.focusProjectSlot ? null : r.projectId })),
      },
      {
        onSuccess: () => {
          setError(null);
          toast(
            weekdays.length > 1 ? `Template saved for ${weekdays.length} days` : 'Template saved',
            'success',
          );
        },
        onError: (e) => setError(e.message),
      },
    );

  const update = (i: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <>
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Input
            className="w-48"
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label="Template name"
          />
          <span className="text-muted-foreground">Focus project:</span>
          <select
            className={cn(inputClass, 'w-44')}
            aria-label="Focus project of the day"
            data-testid="template-focus-project"
            value={entry?.projectId ?? ''}
            onChange={(e) =>
              setMap.mutate(
                {
                  weekdays: [weekday],
                  projectId: e.target.value || null,
                  label: e.target.value ? null : entry?.label,
                },
                { onError: (err) => setError(err.message) },
              )
            }
          >
            <option value="">{entry?.label ? `— ${entry.label}` : 'None'}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <span
            className={cn(
              'ml-auto text-xs tabular',
              career.share !== null && career.share < careerTarget ? 'text-warning' : 'text-muted-foreground',
            )}
            data-testid="template-career-share"
            data-value={career.share === null ? '' : (career.share * 100).toFixed(1)}
          >
            Career {career.car}/{career.work} min
            {career.share !== null ? ` = ${Math.round(career.share * 100)}%` : ''} (target{' '}
            {Math.round(careerTarget * 100)}%)
          </span>
        </div>
        <div className="max-h-[46vh] overflow-y-auto rounded-md border border-border">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-2 py-1.5 font-normal">Start</th>
                <th className="px-2 py-1.5 font-normal">End</th>
                <th className="px-2 py-1.5 font-normal">Title</th>
                <th className="px-2 py-1.5 font-normal">Project</th>
                <th className="px-2 py-1.5 font-normal">Kind</th>
                <th className="px-2 py-1.5" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-t border-border" data-testid="template-row">
                  <td className="px-1 py-1">
                    <Input
                      type="time"
                      className="h-8 w-32"
                      value={r.start}
                      onChange={(e) => update(i, { start: e.target.value })}
                      aria-label="Start"
                    />
                  </td>
                  <td className="px-1 py-1">
                    <Input
                      type="time"
                      className="h-8 w-32"
                      value={r.end}
                      onChange={(e) => update(i, { end: e.target.value })}
                      aria-label="End"
                    />
                  </td>
                  <td className="px-1 py-1">
                    <Input
                      className="h-8"
                      value={r.title}
                      onChange={(e) => update(i, { title: e.target.value })}
                      aria-label="Title"
                    />
                  </td>
                  <td className="px-1 py-1">
                    <select
                      className={cn(inputClass, 'h-8 w-36')}
                      aria-label="Project"
                      value={r.focusProjectSlot ? '__focus' : (r.projectId ?? '')}
                      onChange={(e) =>
                        update(
                          i,
                          e.target.value === '__focus'
                            ? { focusProjectSlot: true, projectId: null }
                            : { focusProjectSlot: false, projectId: e.target.value || null },
                        )
                      }
                    >
                      <option value="">No project</option>
                      <option value="__focus">Focus project of the day</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-1 py-1">
                    <select
                      className={cn(inputClass, 'h-8 w-28')}
                      aria-label="Kind"
                      value={r.kind}
                      onChange={(e) => update(i, { kind: e.target.value as Row['kind'] })}
                    >
                      {KINDS.map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-1 py-1">
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label="Remove row"
                      onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                    >
                      <Trash2 />
                    </Button>
                  </td>
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-center text-muted-foreground">
                    No blocks for this day.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="justify-self-start"
          onClick={() => {
            const last = rows[rows.length - 1];
            const start = last?.end ?? '09:00';
            const end = `${String(Math.min(23, Math.floor(toMin(start) / 60) + 1)).padStart(2, '0')}:${start.slice(3)}`;
            setRows((rs) => [
              ...rs,
              { start, end, title: '', projectId: null, kind: 'flexible', focusProjectSlot: false },
            ]);
          }}
          data-testid="template-add-row"
        >
          <Plus /> Add block
        </Button>
        {error && (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        )}
      </div>
      <DialogFooter>
        <Button variant="ghost" onClick={() => save([1, 2, 3, 4, 5])} disabled={setTemplate.isPending}>
          Save for Mon–Fri
        </Button>
        <Button onClick={() => save([weekday])} disabled={setTemplate.isPending} data-testid="template-save">
          Save
        </Button>
      </DialogFooter>
    </>
  );
}
