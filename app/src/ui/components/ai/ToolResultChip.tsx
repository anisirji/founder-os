import { AlertTriangle, Check, Undo2 } from 'lucide-react';
import { cn } from '../../lib/utils';
import type { ToolResultVM } from '../../types';

/** One command the AI ran, with Undo (SPEC §6.4: every AI write is undoable). */
export function ToolResultChip({ result, onUndo }: { result: ToolResultVM; onUndo: (id: string) => void }) {
  const undone = result.status === 'undone';
  return (
    <div
      data-testid="ai-tool-result"
      data-state={result.status}
      className={cn(
        'flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs',
        result.status === 'failed'
          ? 'border-danger/30 bg-danger/8 text-danger'
          : 'border-border bg-surface-2/70 text-muted-foreground',
      )}
    >
      {result.status === 'failed' ? (
        <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
      ) : (
        <Check
          className={cn('size-3.5 shrink-0', undone ? 'text-faint-foreground' : 'text-success')}
          aria-hidden
        />
      )}
      <span className={cn('min-w-0 flex-1 truncate', undone && 'line-through')}>{result.label}</span>
      {undone ? (
        <span className="text-faint-foreground">Undone</span>
      ) : result.undoable && result.status === 'done' ? (
        <button
          type="button"
          data-testid="ai-tool-undo"
          onClick={() => onUndo(result.id)}
          className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-foreground/80 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Undo2 className="size-3" /> Undo
        </button>
      ) : null}
    </div>
  );
}
