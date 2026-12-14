import type { SectionMeta } from '../../../lib/collect';
import { Card } from '../../../components';
import { Eyebrow } from '../../../components/ui/card';
import { ProjectDot } from '../../../components/common/ProjectChip';
import { toast } from '../../../components/toast';
import { findProject } from '../../../lib/projects';
import { cn } from '../../../lib/utils';
import { runOptional, useProjectRefs, useToday } from '../../../hooks/sessions';

export const section: SectionMeta = { id: 'outcomes', title: "Today's outcomes", order: 40 };

/** TODAY'S OUTCOMES (max 3): tasks due today or priority 1; ticking one completes it (tasks domain). */
export default function OutcomesSection() {
  const today = useToday();
  const projects = useProjectRefs();
  const items = today.data?.outcomes ?? [];
  if (!items.length) return null;
  const complete = async (id: string) => {
    const res = await runOptional('complete_task', { id });
    if (!res.ok)
      toast(
        res.error.code === 'unknown_command' ? 'Completing tasks is not available yet.' : res.error.message,
        'error',
      );
  };
  return (
    <Card className="px-5 py-3.5" data-testid="today-outcomes">
      <Eyebrow>Today&apos;s outcomes</Eyebrow>
      <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1.5">
        {items.map((o) => (
          <li key={o.id} data-testid="outcome-item" data-id={o.id} data-state={o.done ? 'done' : 'open'}>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={o.done}
                disabled={o.done}
                onChange={() => void complete(o.id)}
                className="size-4 accent-current"
              />
              <ProjectDot colorKey={findProject(projects, o.projectId)?.colorKey ?? 'unknown'} />
              <span className={cn(o.done && 'text-muted-foreground line-through')}>{o.title}</span>
            </label>
          </li>
        ))}
      </ul>
    </Card>
  );
}
