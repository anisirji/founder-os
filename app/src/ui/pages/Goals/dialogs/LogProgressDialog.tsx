import { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../components/ui/dialog';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { toast } from '../../../components/toast';
import { useLogGoalProgress } from '../../../hooks/goals';
import type { GoalSummary } from '../views/GoalsView';
import { errorMessage, todayLocal, useTimezone } from '../format';
import { Field, NativeSelect } from '../ui';

function LogProgressForm({ goal, onClose }: { goal: GoalSummary; onClose: () => void }) {
  const tz = useTimezone();
  const log = useLogGoalProgress();
  const [amount, setAmount] = useState('1');
  const [indicatorId, setIndicatorId] = useState(() =>
    goal.kind === 'binary' && goal.indicators[0] ? goal.indicators[0].id : '',
  );
  const [date, setDate] = useState(() => todayLocal(tz));
  const [note, setNote] = useState('');

  const value = Number(amount);
  const valid = Number.isFinite(value) && value !== 0;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    log.mutate(
      {
        goalId: goal.id,
        valueDelta: value,
        indicatorId: indicatorId || null,
        date,
        note: note.trim() || null,
      },
      {
        onSuccess: () => {
          toast(`Logged ${value > 0 ? '+' : ''}${value} on ${goal.title}`, 'success');
          onClose();
        },
        onError: (err) => toast(errorMessage(err), 'error'),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-testid="log-progress-dialog" className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Log progress</DialogTitle>
            <DialogDescription>{goal.title}</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3">
            <Field label="Amount">
              <Input
                autoFocus
                type="number"
                step="any"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                data-testid="log-progress-amount"
                aria-invalid={!valid}
              />
            </Field>
            <Field label="Counts toward">
              <NativeSelect
                className="h-9"
                value={indicatorId}
                onChange={(e) => setIndicatorId(e.target.value)}
                data-testid="log-progress-indicator"
              >
                <option value="">
                  {goal.kind === 'numeric' ? `Result (${goal.unit ?? 'value'})` : 'Goal log only'}
                </option>
                {goal.indicators.map((i) => (
                  <option key={i.id} value={i.id}>
                    Indicator: {i.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <div className="grid grid-cols-[9rem_minmax(0,1fr)] gap-3">
            <Field label="Date">
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
            </Field>
            <Field label="Note">
              <Input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="What happened?"
                data-testid="log-progress-note"
              />
            </Field>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!valid || log.isPending} data-testid="log-progress-submit">
              Log progress
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** "+ Log progress" (SPEC §12.5): a value, optionally against a leading indicator, with a note. */
export function LogProgressDialog({ goal, onClose }: { goal: GoalSummary | null; onClose: () => void }) {
  return goal ? <LogProgressForm key={goal.id} goal={goal} onClose={onClose} /> : null;
}
