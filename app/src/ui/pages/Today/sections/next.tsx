import { ArrowRight, Play } from 'lucide-react';
import type { SectionMeta } from '../../../lib/collect';
import { Button, Card } from '../../../components';
import { Eyebrow } from '../../../components/ui/card';
import { ProjectDot } from '../../../components/common/ProjectChip';
import { toast } from '../../../components/toast';
import { findProject } from '../../../lib/projects';
import { formatMinutes } from '../../../lib/format';
import { run } from '../../../lib/ani';
import { useProjectRefs, useTimeFormat, useToday } from '../../../hooks/sessions';
import { useNextAction } from '../../../hooks/tasks';

export const section: SectionMeta = { id: 'next', title: 'Next', order: 20 };

interface Suggestion {
  taskId: string;
  title: string;
  projectId: string | null;
  reason: string | null;
}

/** Reads the tasks domain's `get_next_action` output without depending on its exact shape. */
export function parseSuggestion(data: unknown): Suggestion | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const inner = (d.suggestion ?? d.next ?? d) as Record<string, unknown> | null;
  if (!inner || typeof inner !== 'object') return null;
  const task = (inner.task ?? inner) as Record<string, unknown>;
  const id = (task.id ?? inner.taskId ?? task.taskId) as unknown;
  const title = task.title as unknown;
  if (typeof id !== 'string' || typeof title !== 'string') return null;
  const reason = (inner.reason ?? d.reason ?? null) as unknown;
  return {
    taskId: id,
    title,
    projectId: ((task.projectId ?? task.project_id) as string | null | undefined) ?? null,
    reason: typeof reason === 'string' ? reason : reasonFromTerms(inner.terms, task.dueAt),
  };
}

/**
 * A short deterministic reason from the score terms (SPEC §13: 4·deadline + 3·goal + 2·fits + 1·age − 2·blocked)
 * when no AI-written reason is available.
 */
export function reasonFromTerms(terms: unknown, dueAt?: unknown): string | null {
  if (!terms || typeof terms !== 'object') return null;
  const t = terms as Record<string, number | undefined>;
  const parts: [number, string][] = [
    [
      4 * (t.deadlineUrgency ?? t.deadline_urgency ?? 0),
      (t.deadlineUrgency ?? t.deadline_urgency ?? 0) >= 1 && dueAt ? 'overdue' : 'deadline is close',
    ],
    [3 * (t.goalWeight ?? t.goal_weight ?? 0), 'moves an active goal'],
    [2 * (t.fitsFreeTime ?? t.fits_free_time ?? 0), 'fits the free time you have'],
    [1 * (t.ageDaysNorm ?? t.age_days_norm ?? 0), 'has been waiting a while'],
  ];
  const top = parts
    .filter(([w]) => w > 0.5)
    .sort((a, b) => b[0] - a[0])
    .slice(0, 2);
  if (!top.length) return null;
  const text = top.map(([, r]) => r).join(' and ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** NEXT row: the next plan block, with the next-action reason (tasks domain `get_next_action`) when available. */
export default function NextSection() {
  const today = useToday();
  const projects = useProjectRefs();
  const time = useTimeFormat();
  const sug = useNextAction();
  const suggestion = parseSuggestion(sug.data);
  const b = today.data?.nextBlock ?? null;
  if (!b && !suggestion) return null;
  const p = findProject(projects, b ? b.projectId : (suggestion?.projectId ?? null));
  const start = () => {
    const input = b
      ? {
          ...(b.taskId ? { taskId: b.taskId } : {}),
          ...(b.projectId ? { projectId: b.projectId } : {}),
          label: b.title,
        }
      : { taskId: suggestion!.taskId };
    void run('start_session', input).catch((err) => toast((err as Error).message, 'error'));
  };
  return (
    <Card
      className="@container flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3.5"
      data-testid="today-next"
    >
      <Eyebrow>Next</Eyebrow>
      {b ? <span className="tabular text-sm text-muted-foreground">{time(b.startAt)}</span> : null}
      <span className="flex min-w-0 flex-1 items-center gap-2 @max-md:min-w-[11rem]">
        <ProjectDot colorKey={p?.colorKey ?? 'unknown'} />
        <span className="truncate font-medium" data-testid="today-next-title">
          {b ? b.title : suggestion!.title}
        </span>
        {b ? <span className="text-sm text-muted-foreground">({formatMinutes(b.minutes)})</span> : null}
      </span>
      {suggestion?.reason ? (
        <span
          className="flex basis-full items-center gap-1 text-xs text-muted-foreground"
          data-testid="today-next-reason"
        >
          <ArrowRight className="size-3" aria-hidden />
          {b && suggestion.taskId !== b.taskId ? `Suggested: ${suggestion.title} — ` : ''}
          {suggestion.reason}
        </span>
      ) : null}
      <Button size="sm" variant="ghost" onClick={start} data-testid="today-next-start">
        <Play /> Start
      </Button>
    </Card>
  );
}
