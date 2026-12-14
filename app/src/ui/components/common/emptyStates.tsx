import { CalendarRange, Flag, Inbox, ListChecks, Sparkles, Timer } from 'lucide-react';
import { EmptyState } from './EmptyState';

/** Canonical empty-state copy: one sentence + one button each (SPEC §12.1). */
export const EMPTY_STATES = {
  today: {
    icon: Timer,
    sentence: 'Nothing is running, so this hour is not being recorded yet.',
    actionLabel: 'Start next task',
  },
  todayNoPlan: {
    icon: CalendarRange,
    sentence: 'Today has no plan yet — let the assistant draft one around your fixed blocks.',
    actionLabel: 'Plan my day ✦',
  },
  inbox: {
    icon: Inbox,
    sentence: 'Inbox is clear — anything you capture lands here first.',
    actionLabel: 'Capture something',
    actionShortcut: '⌥⇧Space',
  },
  timeline: {
    icon: CalendarRange,
    sentence: 'No plan or recorded time for this range.',
    actionLabel: 'Add a block',
  },
  goals: {
    icon: Flag,
    sentence: 'Goals give your tasks a reason — start with one that matters this quarter.',
    actionLabel: 'Add a goal',
  },
  tasks: { icon: ListChecks, sentence: 'No open tasks for this goal yet.', actionLabel: 'Add next step' },
  ai: {
    icon: Sparkles,
    sentence: 'Ask about your time, or tell me what to change.',
    actionLabel: 'Plan my day ✦',
  },
} as const;

export type EmptyStateKey = keyof typeof EMPTY_STATES;

export function PresetEmptyState({
  kind,
  onAction,
  compact,
  className,
}: {
  kind: EmptyStateKey;
  onAction: () => void;
  compact?: boolean;
  className?: string;
}) {
  const p = EMPTY_STATES[kind];
  return <EmptyState {...p} onAction={onAction} compact={compact} className={className} />;
}
