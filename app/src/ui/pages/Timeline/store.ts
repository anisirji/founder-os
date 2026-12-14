import { create } from 'zustand';
import type { CommandOutput } from '@shared/commands';
import type { SegmentRef, TimelineView } from '../../types';
import { onEvent } from '../../lib/ani';

export type Proposal = CommandOutput<'propose_schedule'>;

interface TimelineState {
  view: TimelineView;
  /** anchor local date yyyy-mm-dd (null → today) */
  date: string | null;
  showOriginal: boolean;
  proposal: Proposal | null;
  /** who proposed it (user / ai / mcp …) */
  proposalActor: string | null;
  selected: SegmentRef | null;
  setView(view: TimelineView): void;
  setDate(date: string): void;
  setShowOriginal(show: boolean): void;
  setProposal(p: Proposal | null, actor?: string): void;
  select(ref: SegmentRef | null): void;
}

/** UI-only state of the Timeline page (domain data comes from queries). */
export const useTimelineStore = create<TimelineState>((set) => ({
  // Phones open in Day view: seven two-lane columns don't fit a phone screen.
  view: typeof window !== 'undefined' && window.matchMedia?.('(max-width: 639px)').matches ? 'day' : 'week',
  date: null,
  showOriginal: false,
  proposal: null,
  proposalActor: null,
  selected: null,
  setView: (view) => set({ view }),
  setDate: (date) => set({ date }),
  setShowOriginal: (showOriginal) => set({ showOriginal }),
  setProposal: (proposal, actor) => set({ proposal, proposalActor: proposal ? (actor ?? 'user') : null }),
  select: (selected) => set({ selected }),
}));

// Any propose_schedule call (AI panel, palette, MCP, this page) shows up as ghost blocks here.
if (typeof window !== 'undefined' && window.ani) {
  onEvent('plan:proposal', ({ proposal, actor }) => {
    const s = useTimelineStore.getState();
    if (s.proposal?.proposalId === proposal.proposalId) return;
    s.setProposal(proposal, actor);
    const first =
      proposal.created[0]?.localDate ?? proposal.moved[0]?.after.localDate ?? proposal.deleted[0]?.localDate;
    if (first && s.view === 'month') s.setView('day');
    if (first && !s.date) s.setDate(first);
  });
}
