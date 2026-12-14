import { useState } from 'react';
import { ArrowUpRight, Trash2 } from 'lucide-react';
import { Button } from '../../../components/ui/button';
import { Card } from '../../../components/ui/card';
import { Input } from '../../../components/ui/input';
import { ProjectChip } from '../../../components/common/ProjectChip';
import { toast } from '../../../components/toast';
import { useCreateTask, useDropTask, useParkedTasks, useReopenTask } from '../../../hooks/tasks';
import { dateLabel, errorMessage, localWeekday, useTimezone } from '../format';
import { useProjectRefs } from './GoalsView';

/** The "Not now" list (DECISIONS §16): parked tasks, reviewed on Saturday. */
export function ParkedView() {
  const tz = useTimezone();
  const projects = useProjectRefs();
  const { data, isLoading } = useParkedTasks();
  const create = useCreateTask();
  const reopen = useReopenTask();
  const drop = useDropTask();
  const [title, setTitle] = useState('');
  const isSaturday = localWeekday(tz) === 6;
  const onErr = (e: unknown) => toast(errorMessage(e), 'error');

  return (
    <div className="flex flex-col gap-4" data-testid="parked-view">
      <p className="text-sm text-muted-foreground">
        {isSaturday ? (
          <span className="font-medium text-foreground">It is Saturday: review this list. </span>
        ) : null}
        If it does not help income, interviews or an active commitment in the next 30 days, it waits here. Not
        banned, just not allowed to steal today.
      </p>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) return;
          create.mutate({ title, status: 'parked' }, { onSuccess: () => setTitle(''), onError: onErr });
        }}
      >
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Park an idea or task…"
          data-testid="parked-input"
        />
        <Button type="submit" variant="secondary" disabled={!title.trim()}>
          Park
        </Button>
      </form>
      {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {data && data.length === 0 ? (
        <p className="rounded-xl border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">
          Nothing parked. New ideas that are not urgent land here.
        </p>
      ) : null}
      {data && data.length > 0 ? (
        <Card className="divide-y divide-border p-0" data-testid="parked-list">
          {data.map((t) => (
            <div
              key={t.id}
              data-testid="task-row"
              data-id={t.id}
              data-state={t.status}
              className="flex items-center gap-3 px-4 py-2.5"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">{t.title}</p>
                <div className="mt-0.5 flex items-center gap-3">
                  <ProjectChip projects={projects} projectId={t.projectId} className="text-xs" />
                  <span className="text-xs text-faint-foreground">
                    parked since {dateLabel(t.updatedAt, tz)}
                  </span>
                </div>
              </div>
              <Button
                size="sm"
                variant="ghost"
                data-testid="parked-activate"
                onClick={() =>
                  reopen.mutate(
                    { id: t.id },
                    { onSuccess: () => toast('Moved to your task list', 'success'), onError: onErr },
                  )
                }
              >
                <ArrowUpRight /> Do it now
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Drop ${t.title}`}
                data-testid="parked-drop"
                onClick={() => drop.mutate({ id: t.id }, { onError: onErr })}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
        </Card>
      ) : null}
    </div>
  );
}
