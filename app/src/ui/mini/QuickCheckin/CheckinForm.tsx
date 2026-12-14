import { useState } from 'react';
import { Check, Coffee, CircleSlash, ListChecks, Mic, PencilLine, Shuffle } from 'lucide-react';
import type { CommandInput, CommandOutput } from '@shared/commands';
import { Badge, Button, Input, Textarea } from '../../components';
import { ProjectDot } from '../../components/common/ProjectChip';
import { PeriodBar } from '../../components/today/CheckInCard';
import { toast } from '../../components/toast';
import { findProject } from '../../lib/projects';
import { formatMinutes } from '../../lib/format';
import { cn } from '../../lib/utils';
import { run } from '../../lib/ani';
import { runOptional, useProjectRefs, useTimeFormat } from '../../hooks/sessions';

export type CheckinView = NonNullable<CommandOutput<'get_pending_checkin'>['checkin']>;
type Answer = CommandInput<'record_checkin'>;

/**
 * The check-in answer UI (SPEC §5.2, DECISIONS §17), shared by the Today card and the 360×220 Quick
 * Check-in window (`compact`). Options: On plan · Something else · Break · Not working · Already done,
 * plus "What are you doing?" / "What next?", Correct (text like "11:45–12:15 Learning hotfix"), voice and Skip.
 * Free text that the deterministic parser cannot read goes to the AI domain's `interpret_checkin` when it
 * exists, else it is stored raw and marked for interpretation.
 */
export function CheckinForm({ checkin, compact = false }: { checkin: CheckinView; compact?: boolean }) {
  const projects = useProjectRefs();
  const time = useTimeFormat();
  const [mode, setMode] = useState<'options' | 'other' | 'correct'>('options');
  const [doing, setDoing] = useState('');
  const [next, setNext] = useState('');
  const [projectId, setProjectId] = useState('');
  const [correction, setCorrection] = useState('');
  const [busy, setBusy] = useState(false);
  const planned = checkin.planned;
  const plannedProject = planned ? findProject(projects, planned.projectId) : undefined;

  const extras = () => ({
    ...(doing.trim() ? { doingText: doing.trim() } : {}),
    ...(next.trim() ? { nextIntent: next.trim() } : {}),
  });

  async function answer(input: Answer, after?: () => Promise<unknown>) {
    setBusy(true);
    try {
      const out = await run('record_checkin', { checkinId: checkin.id, ...input });
      if (after) await after();
      if (out.needsInterpretation) toast('Saved your words; they will be turned into time entries.', 'info');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  /** Free text without explicit times: AI interpretation when available, else stored raw. */
  async function answerWithText(text: string, kind: 'other' | 'voice') {
    setBusy(true);
    try {
      const ai = await runOptional('interpret_checkin', { checkinId: checkin.id, text, ...extras() });
      if (ai.ok) return;
      await run('record_checkin', { checkinId: checkin.id, kind, rawText: text, ...extras() });
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const onDone = () =>
    answer({ kind: 'done', ...extras() }, async () => {
      if (planned?.taskId) await runOptional('complete_task', { id: planned.taskId });
    });

  const onVoice = async () => {
    const res = await runOptional('start_voice_capture', { purpose: 'checkin', checkinId: checkin.id });
    if (!res.ok) toast('Voice replies are not available yet. Type what you did instead.', 'info');
  };

  const onSkip = async () => {
    try {
      await run('skip_checkin', { checkinId: checkin.id });
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const period = `${time(checkin.periodStart)}–${time(checkin.periodEnd)}`;
  const btn = compact ? ('xs' as const) : ('sm' as const);

  return (
    <div className={cn('flex flex-col', compact ? 'gap-1.5' : 'gap-3')}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span
          className="flex min-w-0 items-center gap-1.5"
          data-testid="checkin-planned"
          data-value={planned?.title ?? ''}
        >
          <span className="text-muted-foreground">Planned</span>
          <ProjectDot colorKey={plannedProject?.colorKey ?? 'unknown'} />
          <span className="truncate font-medium">{planned?.title ?? 'nothing planned'}</span>
        </span>
        {!compact && checkin.catchUp ? <Badge tone="warning">Catch-up</Badge> : null}
        {!compact ? <span className="tabular text-xs text-faint-foreground">{period}</span> : null}
      </div>
      <div>
        <PeriodBar
          recordedMin={checkin.recordedMin}
          untrackedMin={checkin.untrackedMin}
          colorKey={plannedProject?.colorKey ?? 'unknown'}
        />
        <div className="mt-1 flex justify-between text-[11px] text-muted-foreground tabular">
          <span data-testid="checkin-recorded-min" data-value={checkin.recordedMin}>
            Recorded {formatMinutes(checkin.recordedMin)}
            {checkin.timerMin ? ` (timer ${formatMinutes(checkin.timerMin)})` : ''}
          </span>
          <span
            data-testid="checkin-untracked-min"
            data-value={checkin.untrackedMin}
            className={checkin.untrackedMin > 0 ? 'text-warning' : undefined}
          >
            Untracked {formatMinutes(checkin.untrackedMin)}
          </span>
        </div>
      </div>

      {mode === 'options' ? (
        <>
          <div className={cn('grid gap-1.5', compact ? 'grid-cols-2' : 'grid-cols-[1fr_1fr]')}>
            <Input
              value={doing}
              onChange={(e) => setDoing(e.target.value)}
              placeholder="What are you doing?"
              aria-label="What are you doing?"
              data-testid="checkin-doing-text"
              className={compact ? 'h-7 text-xs' : undefined}
            />
            <Input
              value={next}
              onChange={(e) => setNext(e.target.value)}
              placeholder="What next?"
              aria-label="What next?"
              data-testid="checkin-next-intent"
              className={compact ? 'h-7 text-xs' : undefined}
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button
              size={btn}
              disabled={busy}
              autoFocus={compact}
              data-testid="checkin-confirm"
              onClick={() => void answer({ kind: 'on_plan', ...extras() })}
            >
              <Check /> On plan
            </Button>
            <Button
              size={btn}
              variant="secondary"
              disabled={busy}
              data-testid="checkin-other"
              onClick={() => setMode('other')}
            >
              <Shuffle /> Something else
            </Button>
            <Button
              size={btn}
              variant="secondary"
              disabled={busy}
              data-testid="checkin-break"
              onClick={() => void answer({ kind: 'break', ...extras() })}
            >
              <Coffee /> Break
            </Button>
            <Button
              size={btn}
              variant="secondary"
              disabled={busy}
              data-testid="checkin-not-working"
              onClick={() => void answer({ kind: 'not_working', ...extras() })}
            >
              <CircleSlash /> Not working
            </Button>
            <Button
              size={btn}
              variant="secondary"
              disabled={busy}
              data-testid="checkin-done"
              onClick={() => void onDone()}
            >
              <ListChecks /> Already done
            </Button>
          </div>
          <div className="flex items-center gap-1">
            <Button
              size="xs"
              variant="ghost"
              data-testid="checkin-correct"
              onClick={() => setMode('correct')}
            >
              <PencilLine /> Correct
            </Button>
            <Button size="xs" variant="ghost" data-testid="checkin-voice" onClick={() => void onVoice()}>
              <Mic /> Voice
            </Button>
            <Button
              size="xs"
              variant="ghost"
              className="ml-auto"
              data-testid="checkin-skip"
              onClick={() => void onSkip()}
            >
              Skip
            </Button>
          </div>
        </>
      ) : mode === 'other' ? (
        <form
          className="flex flex-col gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (projectId) void answer({ kind: 'other', projectId, ...extras() });
            else if (doing.trim()) void answerWithText(doing.trim(), 'other');
            else toast('Pick a project or say what you did.', 'info');
          }}
        >
          <div className="flex gap-1.5">
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              aria-label="Project"
              data-testid="checkin-other-project"
              className="h-8 min-w-0 flex-1 rounded-md border border-input bg-surface-2 px-2 text-[13px]"
            >
              <option value="">Project…</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <Input
              value={doing}
              onChange={(e) => setDoing(e.target.value)}
              placeholder="What was it?"
              aria-label="What was it?"
              data-testid="checkin-other-text"
              className="h-8 flex-[2] text-[13px]"
              autoFocus
            />
          </div>
          <div className="flex gap-1.5">
            <Button size={btn} type="submit" disabled={busy} data-testid="checkin-other-submit">
              Save
            </Button>
            <Button size={btn} variant="ghost" type="button" onClick={() => setMode('options')}>
              Back
            </Button>
          </div>
        </form>
      ) : (
        <form
          className="flex flex-col gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            const text = correction.trim();
            if (!text) return;
            void answer({ kind: 'correct', rawText: text, ...extras() });
          }}
        >
          <Textarea
            value={correction}
            onChange={(e) => setCorrection(e.target.value)}
            placeholder="11:45–12:15 Learning hotfix, 12:15–13:00 Career applications"
            aria-label="Correction"
            data-testid="checkin-correct-text"
            rows={compact ? 2 : 3}
            className="text-[13px]"
            autoFocus
          />
          <div className="flex gap-1.5">
            <Button size={btn} type="submit" disabled={busy} data-testid="checkin-correct-submit">
              Save correction
            </Button>
            <Button size={btn} variant="ghost" type="button" onClick={() => setMode('options')}>
              Back
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
