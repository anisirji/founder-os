import { useState } from 'react';
import { Button } from '../../components/ui/button';
import { Input, inputClass } from '../../components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog';
import { toast } from '../../components/toast';
import { useCreateBlock } from '../../hooks/plan';
import type { ProjectRef } from '../../types';
import { hhmm } from './dates';

const KINDS = ['flexible', 'fixed', 'meeting', 'break'] as const;

export function NewBlockDialog({
  range,
  projects,
  timeZone,
  onClose,
}: {
  range: { start: string; end: string } | null;
  projects: ProjectRef[];
  timeZone?: string;
  onClose: () => void;
}) {
  return (
    <Dialog open={!!range} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="new-block-dialog">
        <DialogHeader>
          <DialogTitle>New block</DialogTitle>
          <DialogDescription>
            {range ? `${hhmm(range.start, timeZone)}–${hhmm(range.end, timeZone)}` : ''}
          </DialogDescription>
        </DialogHeader>
        {range && (
          <NewBlockForm
            key={`${range.start}|${range.end}`}
            range={range}
            projects={projects}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function NewBlockForm({
  range,
  projects,
  onClose,
}: {
  range: { start: string; end: string };
  projects: ProjectRef[];
  onClose: () => void;
}) {
  const [title, setTitle] = useState('');
  const [projectId, setProjectId] = useState('');
  const [kind, setKind] = useState<(typeof KINDS)[number]>('flexible');
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const create = useCreateBlock();

  const submit = () => {
    create.mutate(
      {
        title: title.trim() || 'New block',
        projectId: projectId || null,
        startAt: range.start,
        endAt: range.end,
        kind,
        protected: locked,
      },
      {
        onSuccess: (b) => {
          toast(`Added "${b.title}" ${b.localStart}–${b.localEnd}`, 'success');
          onClose();
        },
        onError: (e) => setError(e.message),
      },
    );
  };

  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Input
        autoFocus
        placeholder="What will you work on?"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        data-testid="new-block-title"
        aria-label="Title"
      />
      <div className="grid grid-cols-2 gap-2">
        <select
          className={inputClass}
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
          aria-label="Project"
          data-testid="new-block-project"
        >
          <option value="">No project</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select
          className={inputClass}
          value={kind}
          onChange={(e) => setKind(e.target.value as (typeof KINDS)[number])}
          aria-label="Kind"
          data-testid="new-block-kind"
        >
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
      </div>
      <label className="flex items-center gap-2 text-sm text-muted-foreground">
        <input type="checkbox" checked={locked} onChange={(e) => setLocked(e.target.checked)} />
        Protected (the AI never moves it)
      </label>
      {error && (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={create.isPending} data-testid="new-block-create">
          Add block
        </Button>
      </DialogFooter>
    </form>
  );
}
