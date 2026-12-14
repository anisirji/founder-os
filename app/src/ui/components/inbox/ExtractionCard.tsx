import { useState } from 'react';
import { CalendarClock, Check, CheckSquare, Flag, Pencil, RefreshCcw, X } from 'lucide-react';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Input } from '../ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { ProjectChip, ProjectDot } from '../common/ProjectChip';
import { findProject } from '../../lib/projects';
import { cn } from '../../lib/utils';
import type { ExtractionEdit, ExtractionType, ExtractionVM, ProjectRef } from '../../types';

const TYPE: Record<ExtractionType, { label: string; Icon: typeof Flag }> = {
  task: { label: 'Task', Icon: CheckSquare },
  goal: { label: 'Goal', Icon: Flag },
  event: { label: 'Event', Icon: CalendarClock },
  update: { label: 'Update', Icon: RefreshCcw },
};

export interface ExtractionCardProps {
  extraction: ExtractionVM;
  projects: ProjectRef[];
  onAccept: (id: string) => void;
  onReject: (id: string) => void;
  onEdit: (id: string, edit: ExtractionEdit) => void;
  onOpenEntity?: (id: string) => void;
}

export function ExtractionCard({
  extraction: x,
  projects,
  onAccept,
  onReject,
  onEdit,
  onOpenEntity,
}: ExtractionCardProps) {
  const [editing, setEditing] = useState(false);
  const est = x.fields.find((f) => f.label === 'Estimate')?.value;
  const [draft, setDraft] = useState<ExtractionEdit>({
    title: x.title,
    projectId: x.projectId ?? null,
    estimateMin: est ? parseInt(est, 10) || null : null,
  });
  const t = TYPE[x.type];
  const p = findProject(projects, x.projectId);
  const settled = x.status !== 'proposed';

  return (
    <article
      data-testid="extraction-card"
      data-id={x.id}
      data-type={x.type}
      data-state={x.status}
      data-project={p?.colorKey ?? 'unknown'}
      aria-label={`${t.label}: ${x.title}`}
      className={cn(
        'relative overflow-hidden rounded-lg border border-border bg-surface p-3 pl-4 shadow-card',
        x.status === 'rejected' && 'opacity-55',
      )}
    >
      <span className="absolute inset-y-0 left-0 w-[3px] bg-project" aria-hidden />
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint-foreground">
          <t.Icon className="size-3.5" aria-hidden /> {t.label}
        </span>
        {x.status === 'accepted' && (
          <Badge tone="success">
            <Check /> Accepted
          </Badge>
        )}
        {x.status === 'rejected' && <Badge>Rejected</Badge>}
        {x.duplicateOf && <Badge tone="warning">Possible duplicate</Badge>}
      </div>

      {editing ? (
        <form
          className="mt-2 flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            onEdit(x.id, draft);
            setEditing(false);
          }}
        >
          <Input
            aria-label="Title"
            value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            autoFocus
          />
          <div className="grid grid-cols-[1fr_6rem] gap-2">
            <Select
              value={draft.projectId ?? undefined}
              onValueChange={(v) => setDraft({ ...draft, projectId: v })}
            >
              <SelectTrigger aria-label="Project">
                <SelectValue placeholder="Project…" />
              </SelectTrigger>
              <SelectContent>
                {projects.map((pr) => (
                  <SelectItem key={pr.id} value={pr.id}>
                    <span className="flex items-center gap-2">
                      <ProjectDot colorKey={pr.colorKey} /> {pr.name}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {x.type === 'task' && (
              <Input
                aria-label="Estimate in minutes"
                inputMode="numeric"
                placeholder="min"
                value={draft.estimateMin ?? ''}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    estimateMin: e.target.value ? Number(e.target.value.replace(/\D/g, '')) : null,
                  })
                }
              />
            )}
          </div>
          <div className="flex justify-end gap-1.5">
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button size="sm" type="submit" data-testid="extraction-edit-save">
              Save & accept
            </Button>
          </div>
        </form>
      ) : (
        <>
          <h4 className="mt-1.5 text-sm font-medium leading-snug">{x.title}</h4>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <ProjectChip projects={projects} projectId={x.projectId} className="text-xs" />
            {x.fields.map((f) => (
              <span key={f.label}>
                <span className="text-faint-foreground">{f.label}</span> {f.value}
              </span>
            ))}
          </div>
          {x.status === 'accepted' && x.createdEntityLabel ? (
            <button
              type="button"
              onClick={() => onOpenEntity?.(x.id)}
              className="mt-2 text-xs text-muted-foreground underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              Created {x.createdEntityLabel} ↗
            </button>
          ) : null}
          {!settled && (
            <div className="mt-3 flex gap-1.5">
              <Button size="sm" data-testid="extraction-accept" onClick={() => onAccept(x.id)}>
                <Check /> Accept
              </Button>
              <Button
                size="sm"
                variant="secondary"
                data-testid="extraction-edit"
                onClick={() => setEditing(true)}
              >
                <Pencil /> Edit
              </Button>
              <Button
                size="sm"
                variant="ghost"
                data-testid="extraction-reject"
                onClick={() => onReject(x.id)}
              >
                <X /> Reject
              </Button>
            </div>
          )}
        </>
      )}
    </article>
  );
}
