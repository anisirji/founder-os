import { useEffect, useState } from 'react';
import { Check, Pause, Play, Repeat2, Square, Timer } from 'lucide-react';
import type { SectionMeta } from '../../../lib/collect';
import { Button, Card, Kbd } from '../../../components';
import { Eyebrow } from '../../../components/ui/card';
import { ProjectChip } from '../../../components/common/ProjectChip';
import { toast } from '../../../components/toast';
import { findProject } from '../../../lib/projects';
import { formatElapsed, formatMinutes } from '../../../lib/format';
import { cn } from '../../../lib/utils';
import { run } from '../../../lib/ani';
import {
  runOptional,
  toTaskOptions,
  useCurrentSession,
  useLiveElapsed,
  useOpenTasks,
  useProjectRefs,
  useToday,
} from '../../../hooks/sessions';

export const section: SectionMeta = { id: 'now', title: 'Now', order: 10 };

const isEditable = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(el.tagName));

const fail = (err: unknown) => toast((err as Error).message, 'error');

/** NOW card (SPEC §12.2): current task + timer, Pause/Resume (Space), Complete, Switch task, Stop. */
export default function NowSection() {
  const cur = useCurrentSession();
  const today = useToday();
  const projects = useProjectRefs();
  const s = cur.data?.session ?? null;
  const elapsed = useLiveElapsed(s);
  const [switching, setSwitching] = useState(false);

  const toggle = () => {
    if (!s) return;
    void run(s.state === 'running' ? 'pause_session' : 'resume_session', {}).catch(fail);
  };

  // Space starts/pauses the timer on Today (SPEC §12.1)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.metaKey || e.ctrlKey || e.altKey || isEditable(e.target)) return;
      e.preventDefault();
      if (s) toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const startNext = () => {
    const b = today.data?.currentBlock ?? today.data?.nextBlock;
    if (!b) {
      setSwitching(true);
      return;
    }
    void run('start_session', {
      ...(b.taskId ? { taskId: b.taskId } : {}),
      ...(b.projectId ? { projectId: b.projectId } : {}),
      label: b.title,
    }).catch(fail);
  };

  const complete = async () => {
    if (!s) return;
    try {
      await run('stop_session', {});
      if (s.taskId) {
        const res = await runOptional('complete_task', { id: s.taskId });
        if (!res.ok && res.error.code !== 'unknown_command') toast(res.error.message, 'error');
      }
    } catch (err) {
      fail(err);
    }
  };

  if (!s) {
    return (
      <Card className="@container p-5" data-testid="today-now" data-state="stopped">
        <Eyebrow>Now</Eyebrow>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Timer className="size-5 text-faint-foreground" aria-hidden />
          <p className="min-w-0 flex-1 text-sm text-muted-foreground @max-md:basis-[calc(100%-2rem)]">
            Nothing is running, so this hour is not being recorded yet.
          </p>
          <Button data-testid="timer-start" onClick={startNext}>
            <Play /> Start next task
          </Button>
        </div>
        {switching ? <SwitchPicker onDone={() => setSwitching(false)} mode="start" /> : null}
      </Card>
    );
  }

  const project = findProject(projects, s.projectId);
  const running = s.state === 'running';
  const est = s.estimateMin;
  const over = est != null && elapsed / 60 > est;
  return (
    <Card
      className="@container relative overflow-hidden p-5"
      data-project={project?.colorKey ?? 'unknown'}
      data-testid="today-now"
      data-state={s.state}
    >
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-project/10 to-transparent"
        aria-hidden
      />
      <div className="relative flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Eyebrow>Now</Eyebrow>
          <span className={cn('text-[11px] font-medium', running ? 'text-project' : 'text-warning')}>
            {running ? 'Recording' : 'Paused'}
          </span>
        </div>
        <ProjectChip projects={projects} projectId={s.projectId} suffix={s.goalTitle ?? undefined} />
      </div>
      <div className="relative mt-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <h2 className="min-w-0 text-xl font-semibold tracking-tight" data-testid="today-now-title">
          {s.title}
        </h2>
        <div className="flex items-baseline gap-1.5 tabular">
          <span className={cn('text-[11px]', running ? 'text-project' : 'text-faint-foreground')} aria-hidden>
            {running ? '▶' : '❚❚'}
          </span>
          <span
            className={cn('text-2xl font-semibold tracking-tight', over && 'text-warning')}
            data-testid="today-now-elapsed"
            data-value={elapsed}
          >
            {formatElapsed(elapsed)}
          </span>
          {est != null ? (
            <span className="text-sm text-muted-foreground" data-testid="today-now-estimate" data-value={est}>
              / {formatMinutes(est)}
            </span>
          ) : null}
        </div>
      </div>
      {s.doneWhen ? (
        <p className="relative mt-1.5 text-sm text-muted-foreground">
          <span className="text-faint-foreground">Done when:</span> {s.doneWhen}
        </p>
      ) : null}
      <div className="relative mt-4 flex flex-wrap items-center gap-2">
        {running ? (
          <Button variant="secondary" onClick={toggle} data-testid="timer-pause" aria-keyshortcuts="Space">
            <Pause /> Pause <Kbd keys={['Space']} className="ml-1 @max-md:hidden" />
          </Button>
        ) : (
          <Button variant="secondary" onClick={toggle} data-testid="timer-resume" aria-keyshortcuts="Space">
            <Play /> Resume <Kbd keys={['Space']} className="ml-1 @max-md:hidden" />
          </Button>
        )}
        {s.taskId ? (
          <Button onClick={() => void complete()} data-testid="task-complete">
            <Check /> Complete
          </Button>
        ) : null}
        <Button variant="ghost" onClick={() => setSwitching((v) => !v)} data-testid="task-switch">
          <Repeat2 /> Switch<span className="@max-md:hidden"> task</span>
        </Button>
        <Button
          variant="ghost"
          onClick={() => void run('stop_session', {}).catch(fail)}
          data-testid="timer-stop"
        >
          <Square /> <span className="@max-md:sr-only">Stop</span>
        </Button>
      </div>
      {switching ? <SwitchPicker onDone={() => setSwitching(false)} mode="switch" /> : null}
    </Card>
  );
}

/** Pick a task (from the tasks domain's list_tasks when present) or a project to start or switch to. */
function SwitchPicker({ onDone, mode }: { onDone: () => void; mode: 'start' | 'switch' }) {
  const projects = useProjectRefs();
  const tasks = toTaskOptions(useOpenTasks().data);
  const [value, setValue] = useState('');
  const go = async () => {
    const [kind, id] = value.split(':');
    if (!id) return;
    const input = kind === 't' ? { taskId: id } : { projectId: id };
    try {
      await run(mode === 'switch' ? 'switch_task' : 'start_session', input);
      onDone();
    } catch (err) {
      fail(err);
    }
  };
  return (
    <div className="relative mt-3 flex gap-2" data-testid="switch-picker">
      <select
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-label="Task or project"
        className="h-9 min-w-0 flex-1 rounded-md border border-input bg-surface px-2 text-sm"
        autoFocus
      >
        <option value="">Choose a task or project…</option>
        {tasks.length ? (
          <optgroup label="Tasks">
            {tasks.map((t) => (
              <option key={t.id} value={`t:${t.id}`}>
                {t.title}
              </option>
            ))}
          </optgroup>
        ) : null}
        <optgroup label="Projects">
          {projects.map((p) => (
            <option key={p.id} value={`p:${p.id}`}>
              {p.name}
            </option>
          ))}
        </optgroup>
      </select>
      <Button onClick={() => void go()} disabled={!value} data-testid="switch-submit">
        {mode === 'switch' ? 'Switch' : 'Start'}
      </Button>
      <Button variant="ghost" onClick={onDone}>
        Cancel
      </Button>
    </div>
  );
}
