import { useMemo, useState } from 'react';
import { Target } from 'lucide-react';
import type { CommandOutput } from '@shared/commands';
import { GoalCard } from '../../../components/goals/GoalCard';
import { EmptyState } from '../../../components/common/EmptyState';
import { Button } from '../../../components/ui/button';
import { useGoals } from '../../../hooks/goals';
import { useProjects } from '../../../hooks/projects';
import { toProjectRef } from '../../../lib/projectRefs';
import type { GoalVM, ProjectRef } from '../../../types';
import { dateLabel, useTimezone } from '../format';
import { FocusPanel } from './FocusPanel';

export type GoalSummary = CommandOutput<'list_goals'>[number];

export function toGoalVM(g: GoalSummary, tz: string): GoalVM {
  return {
    id: g.id,
    title: g.title,
    projectId: g.projectId ?? '',
    kind: g.kind,
    status: g.status,
    outcomeDefinition: g.outcomeDefinition ?? undefined,
    currentValue: g.currentValue,
    targetValue: g.targetValue ?? undefined,
    unit: g.unit ?? undefined,
    done: g.done,
    deadlineLabel: g.deadline ? dateLabel(g.deadline, tz) : undefined,
    indicators: g.indicators,
    effortMin: g.effortMinutes,
    weeklyCommitMin: g.weeklyCommitMinutes,
    openTasks: g.openTasks.map((t) => ({
      id: t.id,
      title: t.title,
      estimateMin: t.estimateMin ?? undefined,
    })),
  };
}

export function useProjectRefs(): ProjectRef[] {
  const { data } = useProjects({ includeArchived: true });
  return useMemo(() => (data ?? []).map(toProjectRef), [data]);
}

export function GoalsView({
  onOpen,
  onNew,
  onLogProgress,
}: {
  onOpen: (id: string) => void;
  onNew: () => void;
  onLogProgress: (id: string) => void;
}) {
  const tz = useTimezone();
  const projects = useProjectRefs();
  const [showInactive, setShowInactive] = useState(false);
  const { data: active, isLoading } = useGoals({ status: 'active' });
  const { data: all } = useGoals({ status: 'all' });
  const inactive = (all ?? []).filter((g) => g.status !== 'active');

  return (
    <div className="flex flex-col gap-5">
      <FocusPanel />
      {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {active && active.length === 0 ? (
        <EmptyState
          icon={Target}
          sentence="Add a goal to see results and weekly effort."
          actionLabel="New goal"
          onAction={onNew}
        />
      ) : null}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2" data-testid="goal-list">
        {(active ?? []).map((g) => (
          <GoalCard
            key={g.id}
            goal={toGoalVM(g, tz)}
            projects={projects}
            onOpen={onOpen}
            onLogProgress={onLogProgress}
            onTaskClick={() => onOpen(g.id)}
          />
        ))}
      </div>
      {inactive.length > 0 ? (
        <div className="flex flex-col gap-3">
          <Button
            variant="ghost"
            size="sm"
            className="self-start"
            data-testid="goals-show-inactive"
            onClick={() => setShowInactive((v) => !v)}
          >
            {showInactive ? 'Hide' : 'Show'} paused, done and dropped goals ({inactive.length})
          </Button>
          {showInactive ? (
            <div className="grid grid-cols-1 gap-4 opacity-80 md:grid-cols-2">
              {inactive.map((g) => (
                <GoalCard
                  key={g.id}
                  goal={toGoalVM(g, tz)}
                  projects={projects}
                  onOpen={onOpen}
                  onLogProgress={onLogProgress}
                />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
