import type { ReactNode } from 'react';
import { Settings, Sparkles } from 'lucide-react';
import { Kbd } from '../ui/kbd';
import { cn } from '../../lib/utils';

export type Screen = 'today' | 'inbox' | 'timeline' | 'goals';

export interface TopNavProps {
  active: Screen | 'settings';
  inboxCount?: number;
  aiOpen: boolean;
  onNavigate: (s: Screen | 'settings') => void;
  onToggleAi: () => void;
  /** Small right-side slot (e.g. running timer "▶ Interview prep 0:35"). */
  status?: ReactNode;
}

const SCREENS: { id: Screen; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'inbox', label: 'Inbox' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'goals', label: 'Goals' },
];

/** Global shell header (SPEC §12.1). Four screens only. Leaves room for macOS traffic lights on the left. */
export function TopNav({ active, inboxCount, aiOpen, onNavigate, onToggleAi, status }: TopNavProps) {
  return (
    <header className="flex h-12 items-center gap-1 border-b border-border bg-background/80 pr-3 pl-20 backdrop-blur [-webkit-app-region:drag]">
      <nav aria-label="Main" className="flex items-center gap-0.5 [-webkit-app-region:no-drag]">
        {SCREENS.map((s) => (
          <button
            key={s.id}
            type="button"
            aria-current={active === s.id ? 'page' : undefined}
            onClick={() => onNavigate(s.id)}
            className={cn(
              'flex h-8 items-center gap-1.5 rounded-md px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring',
              active === s.id
                ? 'bg-surface-2 font-medium text-foreground'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {s.label}
            {s.id === 'inbox' && inboxCount ? (
              <span className="tabular rounded-full bg-surface-3 px-1.5 text-[11px] leading-4 text-foreground">
                {inboxCount}
              </span>
            ) : null}
          </button>
        ))}
      </nav>
      <div className="ml-auto flex items-center gap-2 [-webkit-app-region:no-drag]">
        {status}
        <button
          type="button"
          aria-label="Settings"
          aria-current={active === 'settings' ? 'page' : undefined}
          onClick={() => onNavigate('settings')}
          className="flex size-8 items-center justify-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Settings className="size-4" />
        </button>
        <button
          type="button"
          aria-pressed={aiOpen}
          onClick={onToggleAi}
          className={cn(
            'flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring',
            aiOpen
              ? 'border-ai/30 bg-ai-soft text-ai'
              : 'border-border text-muted-foreground hover:text-foreground',
          )}
        >
          <Sparkles className="size-3.5" /> AI <Kbd keys={['⌘', 'J']} />
        </button>
      </div>
    </header>
  );
}
