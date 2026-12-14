import { AlertTriangle, CheckCircle2, CircleDot, KeyRound, Loader2, Sparkles } from 'lucide-react';
import { Badge } from '../ui/badge';
import type { InboxStatus } from '../../types';

const MAP: Record<
  InboxStatus,
  {
    label: string;
    tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'ai';
    Icon: typeof CircleDot;
    spin?: boolean;
  }
> = {
  new: { label: 'New', tone: 'neutral', Icon: CircleDot },
  processing: { label: 'Processing', tone: 'ai', Icon: Loader2, spin: true },
  ready: { label: 'Ready to review', tone: 'info', Icon: Sparkles },
  failed: { label: 'Failed', tone: 'danger', Icon: AlertTriangle },
  needs_key: { label: 'Needs key', tone: 'warning', Icon: KeyRound },
  done: { label: 'Done', tone: 'success', Icon: CheckCircle2 },
};

export function StatusChip({ status }: { status: InboxStatus }) {
  const m = MAP[status];
  return (
    <Badge tone={m.tone} data-status={status}>
      <m.Icon className={m.spin ? 'animate-spin' : undefined} aria-hidden />
      {m.label}
    </Badge>
  );
}
