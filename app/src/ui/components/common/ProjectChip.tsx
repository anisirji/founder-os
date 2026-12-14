import { cn } from '../../lib/utils';
import { findProject } from '../../lib/projects';
import type { ProjectRef } from '../../types';

/** A coloured dot. Decorative unless `label` is given. */
export function ProjectDot({
  colorKey,
  className,
  label,
}: {
  colorKey: string;
  className?: string;
  label?: string;
}) {
  return (
    <span
      data-project={colorKey}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn('inline-block size-2 shrink-0 rounded-full bg-project', className)}
    />
  );
}

/** "● Career" — project name with its colour dot. Pass `suffix` for "Career · Job goal". */
export function ProjectChip({
  projects,
  projectId,
  suffix,
  className,
}: {
  projects: ProjectRef[];
  projectId: string | null | undefined;
  suffix?: string;
  className?: string;
}) {
  const p = findProject(projects, projectId);
  return (
    <span
      className={cn('inline-flex min-w-0 items-center gap-1.5 text-[13px] text-muted-foreground', className)}
    >
      <ProjectDot colorKey={p?.colorKey ?? 'unknown'} />
      <span className="truncate">
        <span className="text-foreground/85">{p?.name ?? 'No project'}</span>
        {suffix ? <span className="text-muted-foreground"> · {suffix}</span> : null}
      </span>
    </span>
  );
}
