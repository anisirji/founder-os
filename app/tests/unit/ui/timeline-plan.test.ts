import { describe, expect, it } from 'vitest';
import { buildTimelineEvents } from '@ui/components/timeline/lanes';
import { DEFAULT_PROJECTS as projects } from '@ui/lib/projects';
import type { PlanBlockVM } from '@ui/types';

const b = (id: string, s: string, e: string, extra: Partial<PlanBlockVM> = {}): PlanBlockVM => ({
  id,
  title: id,
  projectId: 'career',
  start: `2026-12-14T${s}:00`,
  end: `2026-12-14T${e}:00`,
  kind: 'flexible',
  ...extra,
});

describe('timeline lanes: plan-domain additions', () => {
  it('locked blocks are draggable only with lockedEditable (the page asks for confirmation)', () => {
    const blocks = [b('m', '10:00', '11:00', { kind: 'meeting', protected: true })];
    const off = buildTimelineEvents({ planBlocks: blocks, recorded: [], projects });
    expect(off[0]).toMatchObject({ startEditable: false, durationEditable: false });
    const on = buildTimelineEvents({ planBlocks: blocks, recorded: [], projects, lockedEditable: true });
    expect(on[0]).toMatchObject({ startEditable: true, durationEditable: true });
  });

  it('remove ghosts render as struck-through markers and dim the block they replace', () => {
    const ev = buildTimelineEvents({
      planBlocks: [b('x', '09:00', '10:00')],
      recorded: [],
      projects,
      proposal: {
        id: 'p',
        summary: '',
        blocks: [{ ...b('x', '09:00', '10:00'), change: 'remove', replacesId: 'x' }],
      },
    });
    expect(ev.find((e) => e.id === 'plan:x')?.className).toContain('ani-dimmed');
    const ghost = ev.find((e) => e.id === 'ghost:x');
    expect(ghost?.className).toContain('ani-ghost-remove');
    expect(ghost?.extendedProps).toMatchObject({ lane: 'ghost', ghostChange: 'remove', projectId: 'career' });
  });
});
