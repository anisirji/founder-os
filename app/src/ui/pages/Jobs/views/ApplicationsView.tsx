import { useMemo } from 'react';
import { Search } from 'lucide-react';
import { Card } from '../../../components/ui/card';
import { Input } from '../../../components/ui/input';
import { toast } from '../../../components/toast';
import { cn } from '../../../lib/utils';
import {
  useJobApplicationsList,
  useJobConversations,
  useUpdateApplication,
  type JobApplication,
} from '../../../hooks/jobs';
import {
  BOARD_COLUMNS,
  CLOSED,
  filterApplications,
  groupByColumn,
  isDue,
  lastContactByApplication,
  STAGES,
  stageLabel,
  type Stage,
  type StageFilter,
} from '../model';
import { useJobsUi } from '../store';
import {
  dateLabel,
  dateTimeLabel,
  errorMessage,
  NativeSelect,
  Segmented,
  StageSelect,
  useTimezone,
} from '../ui';

function useStageChange() {
  const update = useUpdateApplication();
  return (a: JobApplication, stage: Stage) =>
    update.mutate(
      { id: a.id, stage },
      {
        onSuccess: (r) => {
          if (r.progressLogged)
            toast(`${stageLabel(stage)}: goal progress logged for ${r.company}`, 'success');
        },
        onError: (e) => toast(errorMessage(e), 'error'),
      },
    );
}

function NextAction({ a, nowIso }: { a: JobApplication; nowIso: string }) {
  const tz = useTimezone();
  if (!a.nextAction && !a.nextActionDueAt) return <span className="text-faint-foreground">—</span>;
  const due = isDue(a.nextActionDueAt, nowIso) && !CLOSED.includes(a.stage);
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate">{a.nextAction ?? 'Next action'}</span>
      {a.nextActionDueAt ? (
        <span className={cn('text-xs', due ? 'text-warning' : 'text-muted-foreground')} data-due={due}>
          {due ? 'Due ' : ''}
          {dateTimeLabel(a.nextActionDueAt, tz)}
        </span>
      ) : null}
    </span>
  );
}

/** Applications: searchable list or a board by stage, quick stage change (brief §7). */
export function ApplicationsView({ onOpen }: { onOpen: (id: string) => void }) {
  const tz = useTimezone();
  const ui = useJobsUi();
  const all = useJobApplicationsList({ stage: 'all', sort: 'last_event' });
  const convs = useJobConversations({ status: 'all', limit: 500 });
  const changeStage = useStageChange();
  const contact = useMemo(() => lastContactByApplication(convs.data ?? []), [convs.data]);
  const rows = useMemo(
    () => filterApplications(all.data ?? [], { search: ui.search, stage: ui.stage }),
    [all.data, ui.search, ui.stage],
  );
  const nowIso = new Date().toISOString();
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of all.data ?? []) c[r.stage] = (c[r.stage] ?? 0) + 1;
    return c;
  }, [all.data]);
  const lastContact = (a: JobApplication) => {
    const at = contact.get(a.id);
    if (at) return { at, what: 'Message' };
    return a.lastEventAt ? { at: a.lastEventAt, what: a.lastEvent ?? 'Update' } : null;
  };

  return (
    <div className="flex flex-col gap-4" data-testid="jobs-applications">
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2" aria-label="Applications by stage">
        {STAGES.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => ui.set({ stage: ui.stage === s ? 'open' : s })}
            data-testid={`job-count-${s}`}
            data-value={counts[s] ?? 0}
            className={cn(
              'rounded-full border bg-surface px-2.5 py-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground pointer-coarse:py-1.5',
              ui.stage === s && 'border-ring/60 text-foreground',
            )}
          >
            {stageLabel(s)} <span className="tabular font-medium text-foreground">{counts[s] ?? 0}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative max-sm:w-full">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-faint-foreground" />
          <Input
            value={ui.search}
            onChange={(e) => ui.set({ search: e.target.value })}
            placeholder="Search company, role, next action"
            className="h-8 w-72 pl-8 max-sm:h-10 max-sm:w-full"
            data-testid="jobs-search"
          />
        </div>
        <NativeSelect
          aria-label="Stage filter"
          data-testid="jobs-stage-filter"
          value={ui.stage}
          onChange={(e) => ui.set({ stage: e.target.value as StageFilter })}
          className="w-36 max-sm:h-9 max-sm:flex-1"
        >
          <option value="open">Open</option>
          <option value="all">All stages</option>
          {STAGES.map((s) => (
            <option key={s} value={s}>
              {stageLabel(s)}
            </option>
          ))}
        </NativeSelect>
        <div className="ml-auto">
          <Segmented
            label="Layout"
            value={ui.layout}
            onChange={(v) => ui.set({ layout: v })}
            testId="jobs-layout"
            options={[
              { value: 'list', label: 'List' },
              { value: 'board', label: 'Board' },
            ]}
          />
        </div>
      </div>

      {all.data && !all.data.length ? (
        <p className="rounded-xl border border-dashed px-6 py-12 text-center text-sm text-muted-foreground">
          No applications yet. Add one, or ask Codex to continue your job search.
        </p>
      ) : ui.layout === 'list' ? (
        rows.length === 0 ? (
          <p className="rounded-xl border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">
            No applications match.
          </p>
        ) : (
          <Card className="overflow-x-auto p-0">
            {/* Below sm each row becomes a two-column card (company · stage, then last contact · next action). */}
            <table className="w-full table-fixed text-left text-[13px] max-sm:block">
              <thead className="border-b text-xs text-muted-foreground max-sm:hidden">
                <tr>
                  <th className="w-[28%] px-4 py-2 font-medium">Company · role</th>
                  <th className="w-32 px-3 py-2 font-medium">Stage</th>
                  <th className="w-[22%] px-3 py-2 font-medium">Last contact · event</th>
                  <th className="px-3 py-2 font-medium">Next action · due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border max-sm:block">
                {rows.map((a) => {
                  const lc = lastContact(a);
                  return (
                    <tr
                      key={a.id}
                      data-testid="job-row"
                      data-id={a.id}
                      data-state={a.stage}
                      className="cursor-pointer hover:bg-surface-2/60 max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:items-center max-sm:gap-x-3 max-sm:gap-y-2 max-sm:px-4 max-sm:py-3"
                      onClick={() => onOpen(a.id)}
                    >
                      <td className="px-4 py-2.5 max-sm:block max-sm:p-0">
                        <div className="truncate font-medium max-sm:text-sm">{a.company}</div>
                        <div className="truncate text-xs text-muted-foreground">{a.role}</div>
                      </td>
                      <td
                        className="px-3 py-2.5 max-sm:block max-sm:p-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <StageSelect
                          value={a.stage}
                          label={`Stage for ${a.company}`}
                          onChange={(s) => changeStage(a, s)}
                          className="max-sm:h-9 max-sm:w-32"
                        />
                      </td>
                      <td className="px-3 py-2.5 max-sm:col-span-2 max-sm:block max-sm:p-0 max-sm:text-xs">
                        {lc ? (
                          <span className="flex min-w-0 flex-col max-sm:flex-row max-sm:items-baseline max-sm:gap-1.5">
                            <span className="truncate max-sm:text-muted-foreground">{lc.what}</span>
                            <span className="shrink-0 text-xs text-muted-foreground max-sm:text-faint-foreground">
                              {dateLabel(lc.at, tz)}
                            </span>
                          </span>
                        ) : (
                          <span className="text-faint-foreground max-sm:hidden">—</span>
                        )}
                      </td>
                      <td
                        className={cn(
                          'px-3 py-2.5 max-sm:col-span-2 max-sm:block max-sm:p-0',
                          !a.nextAction && !a.nextActionDueAt && 'max-sm:hidden',
                        )}
                      >
                        <NextAction a={a} nowIso={nowIso} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        )
      ) : (
        <Board rows={rows} onOpen={onOpen} onStage={changeStage} nowIso={nowIso} />
      )}
    </div>
  );
}

function Board({
  rows,
  onOpen,
  onStage,
  nowIso,
}: {
  rows: JobApplication[];
  onOpen: (id: string) => void;
  onStage: (a: JobApplication, s: Stage) => void;
  nowIso: string;
}) {
  const cols = groupByColumn(rows);
  const tz = useTimezone();
  return (
    <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2" data-testid="jobs-board">
      {BOARD_COLUMNS.map((c) => {
        const items = cols.get(c.id) ?? [];
        return (
          <section
            key={c.id}
            data-testid={`jobs-board-col-${c.id}`}
            className="flex min-w-36 flex-1 basis-0 flex-col gap-2 rounded-xl border bg-surface/60 p-2"
          >
            <h3 className="flex items-center justify-between px-1 text-xs font-semibold text-muted-foreground">
              {c.label}
              <span className="tabular text-faint-foreground">{items.length}</span>
            </h3>
            {items.map((a) => (
              <div
                key={a.id}
                data-testid="job-card"
                data-id={a.id}
                className="flex flex-col gap-1.5 rounded-lg border bg-card p-2.5 shadow-card"
              >
                <button type="button" className="text-left" onClick={() => onOpen(a.id)}>
                  <span className="block truncate text-[13px] font-medium">{a.company}</span>
                  <span className="block truncate text-xs text-muted-foreground">{a.role}</span>
                </button>
                {a.nextAction || a.nextActionDueAt ? (
                  <span
                    className={cn(
                      'truncate text-[11.5px]',
                      isDue(a.nextActionDueAt, nowIso) ? 'text-warning' : 'text-muted-foreground',
                    )}
                  >
                    {a.nextAction ?? 'Next'}
                    {a.nextActionDueAt ? ` · ${dateLabel(a.nextActionDueAt, tz)}` : ''}
                  </span>
                ) : null}
                <StageSelect
                  value={a.stage}
                  label={`Stage for ${a.company}`}
                  onChange={(s) => onStage(a, s)}
                  className="h-7 w-full text-xs"
                />
              </div>
            ))}
            {!items.length ? <p className="px-1 py-2 text-[11px] text-faint-foreground">Empty</p> : null}
          </section>
        );
      })}
    </div>
  );
}
