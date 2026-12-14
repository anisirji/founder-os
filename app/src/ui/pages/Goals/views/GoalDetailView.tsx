import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { GoalDetail } from '../../../components/goals/GoalDetail';
import { Button } from '../../../components/ui/button';
import { Card, Eyebrow } from '../../../components/ui/card';
import { Input } from '../../../components/ui/input';
import { toast } from '../../../components/toast';
import { useAddGoalIndicator, useDeleteGoalIndicator, useGoal, useSetGoalStatus } from '../../../hooks/goals';
import { useCompleteTask, useCreateTask, useReopenTask } from '../../../hooks/tasks';
import { dateLabel, dateTimeLabel, errorMessage, useTimezone } from '../format';
import { toGoalVM, useProjectRefs, type GoalSummary } from './GoalsView';

const STATUS_ACTIONS: { status: GoalSummary['status']; label: string }[] = [
  { status: 'done', label: 'Mark done' },
  { status: 'paused', label: 'Pause' },
  { status: 'dropped', label: 'Drop' },
];

/** Goal detail (SPEC §12.5): tasks as milestones, progress log + Log progress, effort chart, activity. */
export function GoalDetailView({
  id,
  onBack,
  onLogProgress,
  onEdit,
}: {
  id: string;
  onBack: () => void;
  onLogProgress: (goal: GoalSummary) => void;
  onEdit: (goal: GoalSummary) => void;
}) {
  const tz = useTimezone();
  const projects = useProjectRefs();
  const { data, error } = useGoal(id);
  const complete = useCompleteTask();
  const reopen = useReopenTask();
  const createTask = useCreateTask();
  const setStatus = useSetGoalStatus();
  const addIndicator = useAddGoalIndicator();
  const deleteIndicator = useDeleteGoalIndicator();
  const [taskTitle, setTaskTitle] = useState('');
  const [indName, setIndName] = useState('');
  const [indTarget, setIndTarget] = useState('');

  if (error) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-sm text-muted-foreground">This goal no longer exists.</p>
        <Button variant="secondary" onClick={onBack}>
          Back to goals
        </Button>
      </div>
    );
  }
  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;

  const goal = data.goal;
  const onErr = (e: unknown) => toast(errorMessage(e), 'error');
  const milestones = data.tasks
    .filter((t) => t.status !== 'dropped')
    .map((t) => ({
      id: t.id,
      title: t.status === 'parked' ? `${t.title} (not now)` : t.title,
      done: t.status === 'done',
      dueLabel: t.dueAt ? dateLabel(t.dueAt, tz) : undefined,
    }));

  return (
    <div className="flex flex-col gap-4" data-testid="goal-detail" data-id={goal.id}>
      <GoalDetail
        goal={toGoalVM(goal, tz)}
        projects={projects}
        milestones={milestones}
        progress={data.progress.map((p) => ({
          id: p.id,
          dateLabel: dateLabel(p.date, tz),
          delta: p.valueDelta,
          note: [p.indicatorName, p.note].filter(Boolean).join(' · ') || undefined,
        }))}
        weeklyEffort={data.weeklyEffort.map((w) => ({
          weekLabel: dateLabel(w.weekLabel, tz),
          minutes: w.minutes,
        }))}
        activity={data.activity.map((a) => ({
          id: a.id,
          whenLabel: dateTimeLabel(a.startAt, tz),
          label: a.label ?? data.tasks.find((t) => t.id === a.taskId)?.title ?? 'Recorded work',
          minutes: a.minutes,
          source: a.source,
          projectId: a.projectId ?? '',
        }))}
        onBack={onBack}
        onLogProgress={() => onLogProgress(goal)}
        onToggleMilestone={(taskId, done) =>
          (done ? complete : reopen).mutate({ id: taskId }, { onError: onErr })
        }
      />

      <Card className="grid gap-5 p-4 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Eyebrow>Add a task to this goal</Eyebrow>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!taskTitle.trim()) return;
              createTask.mutate(
                { title: taskTitle, goalId: goal.id },
                { onSuccess: () => setTaskTitle(''), onError: onErr },
              );
            }}
          >
            <Input
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
              placeholder="Next step…"
              data-testid="goal-detail-task-input"
            />
            <Button type="submit" variant="secondary" disabled={!taskTitle.trim()}>
              <Plus /> Add
            </Button>
          </form>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => onEdit(goal)} data-testid="goal-edit">
              Edit goal
            </Button>
            {goal.status === 'active' ? (
              STATUS_ACTIONS.map((a) => (
                <Button
                  key={a.status}
                  size="sm"
                  variant="ghost"
                  data-testid={`goal-status-${a.status}`}
                  onClick={() =>
                    setStatus.mutate(
                      { id: goal.id, status: a.status },
                      { onSuccess: () => toast(`Goal ${a.status}`, 'success'), onError: onErr },
                    )
                  }
                >
                  {a.label}
                </Button>
              ))
            ) : (
              <Button
                size="sm"
                variant="ghost"
                data-testid="goal-status-active"
                onClick={() => setStatus.mutate({ id: goal.id, status: 'active' }, { onError: onErr })}
              >
                Make active again ({goal.status})
              </Button>
            )}
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <Eyebrow>Leading indicators (weekly targets)</Eyebrow>
          <ul className="flex flex-col gap-1">
            {goal.indicators.length === 0 ? (
              <li className="text-xs text-muted-foreground">No indicators yet.</li>
            ) : null}
            {goal.indicators.map((i) => (
              <li key={i.id} className="flex items-center gap-2 text-sm">
                <span className="flex-1">{i.name}</span>
                <span className="tabular text-xs text-muted-foreground">
                  {i.thisWeek}/{i.weeklyTarget} this week
                </span>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={`Remove indicator ${i.name}`}
                  onClick={() => deleteIndicator.mutate({ id: i.id }, { onError: onErr })}
                >
                  <X />
                </Button>
              </li>
            ))}
          </ul>
          <form
            className="grid grid-cols-[minmax(0,1fr)_5rem_auto] gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!indName.trim()) return;
              addIndicator.mutate(
                { goalId: goal.id, name: indName, weeklyTarget: Number(indTarget) || 0 },
                {
                  onSuccess: () => {
                    setIndName('');
                    setIndTarget('');
                  },
                  onError: onErr,
                },
              );
            }}
          >
            <Input value={indName} onChange={(e) => setIndName(e.target.value)} placeholder="Indicator" />
            <Input
              type="number"
              min={0}
              value={indTarget}
              onChange={(e) => setIndTarget(e.target.value)}
              placeholder="/ week"
              aria-label="Weekly target"
            />
            <Button type="submit" variant="secondary" disabled={!indName.trim()}>
              Add
            </Button>
          </form>
        </div>
      </Card>
    </div>
  );
}
