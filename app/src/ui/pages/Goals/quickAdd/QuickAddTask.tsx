import { useEffect, useState } from 'react';
import { CalendarClock, Clock, Flag, Lightbulb } from 'lucide-react';
import type { CommandOutput } from '@shared/commands';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../../components/ui/dialog';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { toast } from '../../../components/toast';
import { useProjects } from '../../../hooks/projects';
import { run } from '../../../lib/ani';
import { formatMinutes } from '../../../lib/format';
import { useCommandQuery } from '../../../lib/query';
import { cn } from '../../../lib/utils';
import { dateTimeLabel, errorMessage, useTimezone } from '../format';
import { NativeSelect } from '../ui';
import { useQuickAdd } from './store';

type Decision = CommandOutput<'triage_task'>['decision'];
interface Draft {
  title: string;
  projectId?: string | null;
  estimateMin?: number;
  priority?: 1 | 2 | 3 | 4;
  dueAt?: string;
}

const HINT_TONE: Record<Decision, 'danger' | 'info' | 'neutral'> = {
  prioritise: 'danger',
  schedule: 'info',
  park: 'neutral',
};
const HINT_LABEL: Record<Decision, string> = {
  prioritise: 'Prioritise',
  schedule: 'Schedule',
  park: 'Park it',
};

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Local parse of quick-add text (no AI): "Fix login 45m Learning tomorrow 5pm p1". */
async function parseDraft(text: string): Promise<Draft> {
  const r = await run('parse_palette', { text: `add task ${text}` });
  if (r.kind === 'command' && r.command === 'create_task' && r.input) return r.input as unknown as Draft;
  return { title: text.trim() };
}

function QuickAddDialog({ initialText, onClose }: { initialText: string; onClose: () => void }) {
  const tz = useTimezone();
  const { data: projects } = useProjects();
  const [text, setText] = useState(initialText);
  const [project, setProject] = useState<string>('auto');
  const [busy, setBusy] = useState(false);
  const debounced = useDebounced(text.trim(), 120);

  const parsed = useCommandQuery(
    'parse_palette',
    { text: `add task ${debounced}` },
    { enabled: !!debounced, entities: ['projects', 'goals', 'goal_indicators'] },
  );
  const draft: Draft | null = !debounced
    ? null
    : parsed.data?.kind === 'command' && parsed.data.command === 'create_task' && parsed.data.input
      ? (parsed.data.input as unknown as Draft)
      : { title: debounced };
  const projectId = project === 'auto' ? (draft?.projectId ?? null) : project || null;
  const triage = useCommandQuery(
    'triage_task',
    { title: draft?.title ?? 'x', dueAt: draft?.dueAt ?? null, projectId },
    { enabled: !!draft?.title, entities: ['projects', 'goals'] },
  );
  const decision = draft?.title ? triage.data?.decision : undefined;
  const parkFirst = decision === 'park';

  const submit = async (status: 'todo' | 'parked') => {
    const raw = text.trim();
    if (!raw || busy) return;
    setBusy(true);
    try {
      const d = await parseDraft(raw);
      const pid = project === 'auto' ? (d.projectId ?? null) : project || null;
      const task = await run('create_task', { ...d, projectId: pid, status });
      toast(status === 'parked' ? `Parked: ${task.title}` : `Added: ${task.title}`, 'success');
      onClose();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const projectName = (id: string | null | undefined) => projects?.find((p) => p.id === id)?.name;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        data-testid="quick-add-task"
        className="top-[28%] gap-3 sm:max-w-xl"
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>New task</DialogTitle>
          <DialogDescription className="text-xs">
            Type naturally: “Fix Learning driver login 45m Learning tomorrow 5pm p1”.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit(parkFirst ? 'parked' : 'todo');
          }}
          className="flex flex-col gap-3"
        >
          <div className="flex gap-2">
            <Input
              autoFocus
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="What needs doing?"
              data-testid="quick-add-input"
              className="h-10 text-[15px]"
            />
            <NativeSelect
              aria-label="Project"
              value={project}
              onChange={(e) => setProject(e.target.value)}
              className="h-10 w-44"
              data-testid="quick-add-project"
            >
              <option value="auto">
                {draft?.projectId ? `${projectName(draft.projectId)} (auto)` : 'Project: auto'}
              </option>
              <option value="">No project</option>
              {(projects ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          {draft ? (
            <div className="flex flex-wrap items-center gap-1.5 text-xs" data-testid="quick-add-preview">
              <span className="text-muted-foreground">“{draft.title}”</span>
              {projectId ? <Badge tone="project">{projectName(projectId)}</Badge> : null}
              {draft.estimateMin ? (
                <Badge>
                  <Clock /> {formatMinutes(draft.estimateMin)}
                </Badge>
              ) : null}
              {draft.dueAt ? (
                <Badge>
                  <CalendarClock /> {dateTimeLabel(draft.dueAt, tz)}
                </Badge>
              ) : null}
              {draft.priority ? (
                <Badge>
                  <Flag /> P{draft.priority}
                </Badge>
              ) : null}
            </div>
          ) : null}
          {decision && triage.data ? (
            <div
              data-testid="quick-add-hint"
              data-decision={decision}
              className={cn('flex items-start gap-2 rounded-md border bg-surface px-3 py-2 text-[13px]')}
            >
              <Lightbulb className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div className="flex-1">
                <Badge tone={HINT_TONE[decision]} className="mr-2">
                  {HINT_LABEL[decision]}
                </Badge>
                <span className="text-muted-foreground">{triage.data.reason}</span>
              </div>
            </div>
          ) : null}
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            {parkFirst ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!text.trim() || busy}
                  onClick={() => void submit('todo')}
                >
                  Add anyway
                </Button>
                <Button type="submit" disabled={!text.trim() || busy} data-testid="quick-add-submit">
                  Park it
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!text.trim() || busy}
                  onClick={() => void submit('parked')}
                  data-testid="quick-add-park"
                >
                  Not now
                </Button>
                <Button type="submit" disabled={!text.trim() || busy} data-testid="quick-add-submit">
                  Add task
                </Button>
              </>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * ⌘N quick add (SPEC §12.1) with the "new task arrives" decision hint (DECISIONS §16).
 * Mounted once by the shell; the palette action "New task…" opens it too.
 */
export function QuickAddHost() {
  const open = useQuickAdd((s) => s.open);
  const initialText = useQuickAdd((s) => s.initialText);
  const show = useQuickAdd((s) => s.show);
  const hide = useQuickAdd((s) => s.hide);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        show();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [show]);

  return open ? <QuickAddDialog initialText={initialText} onClose={hide} /> : null;
}
