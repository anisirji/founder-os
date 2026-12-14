import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../components/ui/dialog';
import { Button } from '../../../components/ui/button';
import { Input, Textarea } from '../../../components/ui/input';
import { toast } from '../../../components/toast';
import { useCreateGoal, useUpdateGoal } from '../../../hooks/goals';
import { useProjects } from '../../../hooks/projects';
import type { GoalSummary } from '../views/GoalsView';
import { errorMessage } from '../format';
import { Field, NativeSelect, Segmented } from '../ui';

interface IndicatorDraft {
  name: string;
  weeklyTarget: string;
}

/** New goal (or edit an existing one). Advanced fields sit behind "More" (SPEC §12.1). */
function GoalFormDialogForm({
  open,
  goal,
  onClose,
  onCreated,
}: {
  open: boolean;
  /** edit mode when given */
  goal?: GoalSummary | null;
  onClose: () => void;
  onCreated?: (id: string) => void;
}) {
  const { data: projects } = useProjects();
  const create = useCreateGoal();
  const update = useUpdateGoal();
  const [title, setTitle] = useState(() => goal?.title ?? '');
  const [projectId, setProjectId] = useState(() => goal?.projectId ?? '');
  const [kind, setKind] = useState<'binary' | 'numeric'>(() => goal?.kind ?? 'binary');
  const [target, setTarget] = useState(() => (goal?.targetValue != null ? String(goal.targetValue) : ''));
  const [unit, setUnit] = useState(() => goal?.unit ?? '');
  const [commitHours, setCommitHours] = useState(() =>
    goal?.weeklyCommitMinutes ? String(Math.round((goal.weeklyCommitMinutes / 60) * 100) / 100) : '',
  );
  const [deadline, setDeadline] = useState(() => goal?.deadline ?? '');
  const [outcome, setOutcome] = useState(() => goal?.outcomeDefinition ?? '');
  const [indicators, setIndicators] = useState<IndicatorDraft[]>([]);
  const [more, setMore] = useState(() => !!goal?.outcomeDefinition);
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);

  const commitMinutes = commitHours.trim() ? Math.round(Number(commitHours) * 60) : null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const common = {
      title,
      projectId: projectId || null,
      kind,
      targetValue: kind === 'numeric' && target.trim() ? Number(target) : null,
      unit: kind === 'numeric' ? unit || null : null,
      deadline: deadline || null,
      weeklyCommitMinutes: commitMinutes,
      outcomeDefinition: outcome || null,
    };
    const onError = (err: unknown) => {
      const field = (err as { field?: string }).field;
      setError({ field, message: errorMessage(err) });
    };
    if (goal) {
      update.mutate(
        { id: goal.id, ...common },
        {
          onSuccess: () => {
            toast('Goal updated', 'success');
            onClose();
          },
          onError,
        },
      );
      return;
    }
    create.mutate(
      {
        ...common,
        indicators: indicators
          .filter((i) => i.name.trim())
          .map((i) => ({ name: i.name.trim(), weeklyTarget: Number(i.weeklyTarget) || 0 })),
      },
      {
        onSuccess: (g) => {
          toast(`Goal "${g.title}" added`, 'success');
          onClose();
          onCreated?.(g.id);
        },
        onError,
      },
    );
  };

  const invalid = (f: string) => (error?.field === f ? true : undefined);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-testid="goal-form" className="sm:max-w-lg">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{goal ? 'Edit goal' : 'New goal'}</DialogTitle>
          </DialogHeader>
          <Field label="Goal">
            <Input
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Secure a new job"
              data-testid="goal-form-title"
              aria-invalid={invalid('title')}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Project">
              <NativeSelect
                className="h-9"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                data-testid="goal-form-project"
              >
                <option value="">No project</option>
                {(projects ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Result">
              <Segmented
                label="Goal kind"
                value={kind}
                onChange={setKind}
                testId="goal-form-kind"
                options={[
                  { value: 'binary', label: 'Done / not done' },
                  { value: 'numeric', label: 'A number' },
                ]}
              />
            </Field>
          </div>
          {kind === 'numeric' ? (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Target">
                <Input
                  type="number"
                  min={0}
                  step="any"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  placeholder="200"
                  data-testid="goal-form-target"
                  aria-invalid={invalid('targetValue')}
                />
              </Field>
              <Field label="Unit">
                <Input
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  placeholder="applications"
                  data-testid="goal-form-unit"
                />
              </Field>
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Weekly commitment (hours)">
              <Input
                type="number"
                min={0}
                step="0.25"
                value={commitHours}
                onChange={(e) => setCommitHours(e.target.value)}
                placeholder="e.g. 6"
                data-testid="goal-form-commit"
                aria-invalid={invalid('weeklyCommitMinutes')}
              />
            </Field>
            <Field label="Deadline">
              <Input
                type="date"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                aria-invalid={invalid('deadline')}
              />
            </Field>
          </div>
          {more ? (
            <>
              <Field label="Outcome: what does done look like?">
                <Textarea value={outcome} onChange={(e) => setOutcome(e.target.value)} rows={2} />
              </Field>
              {!goal ? (
                <div className="flex flex-col gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    Leading indicators (per week)
                  </span>
                  {indicators.map((ind, i) => (
                    <div key={i} className="grid grid-cols-[minmax(0,1fr)_6rem_2rem] gap-2">
                      <Input
                        value={ind.name}
                        placeholder="Applications"
                        aria-label="Indicator name"
                        onChange={(e) =>
                          setIndicators((xs) =>
                            xs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)),
                          )
                        }
                      />
                      <Input
                        type="number"
                        min={0}
                        value={ind.weeklyTarget}
                        placeholder="50"
                        aria-label="Weekly target"
                        onChange={(e) =>
                          setIndicators((xs) =>
                            xs.map((x, j) => (j === i ? { ...x, weeklyTarget: e.target.value } : x)),
                          )
                        }
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Remove indicator"
                        onClick={() => setIndicators((xs) => xs.filter((_, j) => j !== i))}
                      >
                        <X />
                      </Button>
                    </div>
                  ))}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="self-start"
                    onClick={() => setIndicators((xs) => [...xs, { name: '', weeklyTarget: '' }])}
                  >
                    <Plus /> Add indicator
                  </Button>
                </div>
              ) : null}
            </>
          ) : (
            <Button type="button" variant="link" className="self-start text-xs" onClick={() => setMore(true)}>
              More (outcome, indicators)
            </Button>
          )}
          {error ? (
            <p role="alert" className="text-sm text-danger" data-testid="goal-form-error">
              {error.message}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!title.trim() || create.isPending || update.isPending}
              data-testid="goal-form-submit"
            >
              {goal ? 'Save' : 'Add goal'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function GoalFormDialog(props: Parameters<typeof GoalFormDialogForm>[0]) {
  return props.open ? <GoalFormDialogForm key={props.goal?.id ?? 'new'} {...props} /> : null;
}
