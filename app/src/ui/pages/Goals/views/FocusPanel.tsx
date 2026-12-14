import { AlertTriangle } from 'lucide-react';
import type { CommandOutput } from '@shared/commands';
import { Card, Eyebrow } from '../../../components/ui/card';
import { ProjectDot } from '../../../components/common/ProjectChip';
import { toast } from '../../../components/toast';
import { useFocusStatus, useSetProjectStatus } from '../../../hooks/projects';
import { projectColorKey } from '../../../lib/projectRefs';
import { errorMessage } from '../format';
import { NativeSelect } from '../ui';

type Project = CommandOutput<'get_focus_status'>['active'][number];
type Status = Project['status'];

const COLUMNS: { status: Status; label: string; hint: string }[] = [
  { status: 'active', label: 'Active', hint: 'Current missions' },
  { status: 'queued', label: 'Queued', hint: 'Next, once one finishes' },
  { status: 'frozen', label: 'Frozen', hint: 'No time this month' },
];

/** Focus status of projects (DECISIONS §16): max 3 active missions, warn but never block. */
export function FocusPanel() {
  const { data } = useFocusStatus();
  const setStatus = useSetProjectStatus();
  if (!data) return null;

  const change = (p: Project, status: Status) =>
    setStatus.mutate(
      { id: p.id, status },
      {
        onSuccess: (r) =>
          r.warning ? toast(r.warning, 'info') : toast(`${p.name} is now ${status}`, 'success'),
        onError: (e) => toast(errorMessage(e), 'error'),
      },
    );

  return (
    <Card className="flex flex-col gap-3 p-4" data-testid="focus-panel" data-active-count={data.activeCount}>
      <div className="flex items-center justify-between gap-3">
        <Eyebrow>Focus</Eyebrow>
        <span className="text-xs text-muted-foreground">
          <span className="tabular font-medium text-foreground">{data.activeCount}</span> of {data.maxActive}{' '}
          active missions
        </span>
      </div>
      {data.warning ? (
        <p
          role="alert"
          data-testid="focus-warning"
          className="flex items-center gap-2 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-[13px] text-warning"
        >
          <AlertTriangle className="size-4 shrink-0" aria-hidden />
          {data.warning}
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-3">
        {COLUMNS.map((col) => {
          const items = data[col.status];
          return (
            <section key={col.status} aria-label={col.label} data-testid={`focus-column-${col.status}`}>
              <h3 className="text-[13px] font-medium">
                {col.label} <span className="text-xs font-normal text-faint-foreground">· {col.hint}</span>
              </h3>
              <ul className="mt-1.5 flex flex-col gap-1">
                {items.length === 0 ? <li className="text-xs text-faint-foreground">None</li> : null}
                {items.map((p) => (
                  <li
                    key={p.id}
                    data-testid="focus-project"
                    data-id={p.id}
                    data-status={p.status}
                    className="flex items-center gap-2 rounded-md px-1 py-0.5 text-[13px]"
                  >
                    <ProjectDot colorKey={projectColorKey(p.name, p.color)} />
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    <NativeSelect
                      aria-label={`Focus status of ${p.name}`}
                      data-testid="focus-status-select"
                      value={p.status}
                      onChange={(e) => change(p, e.target.value as Status)}
                      className="h-7 w-24 text-xs"
                    >
                      <option value="active">Active</option>
                      <option value="queued">Queued</option>
                      <option value="frozen">Frozen</option>
                    </NativeSelect>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </Card>
  );
}
