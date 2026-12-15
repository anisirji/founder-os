import { useState } from 'react';
import { Check, Coffee, CornerDownLeft, Mic, PencilLine, Square, X } from 'lucide-react';
import { Button } from '../ui/button';
import { ProjectDot } from '../common/ProjectChip';
import { PeriodBar } from '../today/CheckInCard';
import { findProject } from '../../lib/projects';
import { formatMinutes, formatTimeRange } from '../../lib/format';
import { cn } from '../../lib/utils';
import type { CheckInVM, ProjectRef } from '../../types';

export const QUICK_CHECKIN_SIZE = { width: 360, height: 220 } as const;

export interface QuickCheckInProps {
  checkIn: CheckInVM;
  projects: ProjectRef[];
  onConfirm: () => void;
  onCorrect: () => void;
  onBreak: () => void;
  onVoice: () => void;
  /** Free text reply ("was on a call with recruiter") — interpreted by AI, then shown for confirmation. */
  onReplyText: (text: string) => void;
  onSkip: () => void;
  onClose: () => void;
  voiceState?: 'idle' | 'recording' | 'processing';
  className?: string;
}

/**
 * Layout for the always-on-top 360×220 BrowserWindow (frameless). The header is the drag region.
 * Render it as the whole window body; the gallery frames it at the exact size.
 */
export function QuickCheckIn({
  checkIn,
  projects,
  onConfirm,
  onCorrect,
  onBreak,
  onVoice,
  onReplyText,
  onSkip,
  onClose,
  voiceState = 'idle',
  className,
}: QuickCheckInProps) {
  const [text, setText] = useState('');
  const p = checkIn.planned ? findProject(projects, checkIn.planned.projectId) : undefined;
  return (
    <div
      role="dialog"
      aria-label={`Check-in ${checkIn.dueLabel}`}
      className={cn(
        'flex h-[220px] w-[360px] flex-col overflow-hidden rounded-xl border border-border bg-surface text-foreground shadow-pop',
        className,
      )}
    >
      <header className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border pr-1.5 pl-3 [-webkit-app-region:drag]">
        <div className="flex min-w-0 items-center gap-2 text-xs">
          <span className="font-semibold">Check-in {checkIn.dueLabel}</span>
          <span className="tabular text-faint-foreground">
            {formatTimeRange(new Date(checkIn.periodStart), new Date(checkIn.periodEnd))}
          </span>
        </div>
        <div className="flex items-center [-webkit-app-region:no-drag]">
          <Button size="xs" variant="ghost" onClick={onSkip}>
            Skip
          </Button>
          <Button size="icon-xs" variant="ghost" aria-label="Close" onClick={onClose}>
            <X />
          </Button>
        </div>
      </header>

      <div className="flex flex-1 flex-col gap-2 px-3 pt-2.5 pb-3">
        <div className="flex items-center gap-1.5 text-[13px]">
          <span className="text-muted-foreground">Planned</span>
          <ProjectDot colorKey={p?.colorKey ?? 'unknown'} />
          <span className="truncate font-medium">{checkIn.planned?.title ?? 'nothing planned'}</span>
        </div>
        <div>
          <PeriodBar
            recordedMin={checkIn.recordedMin}
            untrackedMin={checkIn.untrackedMin}
            colorKey={p?.colorKey ?? 'unknown'}
          />
          <div className="mt-1 flex justify-between text-[11px] text-muted-foreground tabular">
            <span>Recorded {formatMinutes(checkIn.recordedMin)}</span>
            <span className={checkIn.untrackedMin > 0 ? 'text-warning' : undefined}>
              Untracked {formatMinutes(checkIn.untrackedMin)}
            </span>
          </div>
        </div>
        <form
          className="relative"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) {
              onReplyText(text.trim());
              setText('');
            }
          }}
        >
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Or type what you did…"
            aria-label="Reply in your own words"
            className="h-8 w-full rounded-md border border-input bg-surface-2 pr-7 pl-2.5 text-[13px] outline-none pointer-coarse:text-base placeholder:text-faint-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
          />
          <CornerDownLeft
            className="pointer-events-none absolute top-2 right-2 size-3.5 text-faint-foreground"
            aria-hidden
          />
        </form>
        <div className="mt-auto grid grid-cols-[1fr_1fr_1fr_auto] gap-1.5">
          <Button size="sm" onClick={onConfirm} autoFocus>
            <Check /> Confirm
          </Button>
          <Button size="sm" variant="secondary" onClick={onCorrect}>
            <PencilLine /> Correct
          </Button>
          <Button size="sm" variant="secondary" onClick={onBreak}>
            <Coffee /> Break
          </Button>
          <Button
            size="icon-sm"
            variant={voiceState === 'recording' ? 'destructive' : 'secondary'}
            onClick={onVoice}
            disabled={voiceState === 'processing'}
            aria-label={voiceState === 'recording' ? 'Stop voice reply' : 'Reply by voice'}
            aria-pressed={voiceState === 'recording'}
          >
            {voiceState === 'recording' ? <Square /> : <Mic />}
          </Button>
        </div>
      </div>
    </div>
  );
}
