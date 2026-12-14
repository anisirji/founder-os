import { describe, expect, it } from 'vitest';
import {
  assignTracks,
  buildMonthSummaries,
  buildTimelineEvents,
  parseEventId,
} from '@ui/components/timeline/lanes';
import { DEFAULT_PROJECTS as projects } from '@ui/lib/projects';
import type { PlanBlockVM, RecordedSegmentVM } from '@ui/types';

const b = (id: string, s: string, e: string, extra: Partial<PlanBlockVM> = {}): PlanBlockVM => ({
  id,
  title: id,
  projectId: 'career',
  start: `2026-12-14T${s}:00`,
  end: `2026-12-14T${e}:00`,
  kind: 'flexible',
  ...extra,
});

describe('assignTracks', () => {
  it('gives non-overlapping items one full track', () => {
    const t = assignTracks([b('a', '09:00', '10:00'), b('b', '10:00', '11:00')]);
    expect(t.get('a')).toEqual({ track: 0, tracks: 1 });
    expect(t.get('b')).toEqual({ track: 0, tracks: 1 });
  });
  it('splits an overlapping cluster and reuses freed tracks', () => {
    const t = assignTracks([b('a', '09:00', '11:00'), b('b', '09:30', '10:00'), b('c', '10:00', '10:30')]);
    expect(t.get('a')).toEqual({ track: 0, tracks: 2 });
    expect(t.get('b')).toEqual({ track: 1, tracks: 2 });
    expect(t.get('c')).toEqual({ track: 1, tracks: 2 });
  });
  it('caps at three tracks', () => {
    const items = ['a', 'b', 'c', 'd'].map((id) => b(id, '09:00', '10:00'));
    const t = assignTracks(items);
    expect(Math.max(...[...t.values()].map((v) => v.tracks))).toBe(3);
  });
});

describe('buildTimelineEvents', () => {
  const plan = [b('fixed', '10:00', '11:00', { kind: 'fixed' }), b('flex', '14:00', '15:00')];
  const rec: RecordedSegmentVM[] = [
    {
      id: 'r1',
      label: 'x',
      projectId: 'learning',
      start: '2026-12-14T10:00:00',
      end: '2026-12-14T10:30:00',
      source: 'timer',
    },
  ];

  it('puts plan in the left lane and recorded in the right lane with source classes', () => {
    const ev = buildTimelineEvents({ planBlocks: plan, recorded: rec, projects });
    const p = ev.find((e) => e.id === 'plan:flex')!;
    const r = ev.find((e) => e.id === 'rec:r1')!;
    expect(p.className).toContain('ani-lane-plan');
    expect(r.className).toContain('ani-lane-rec');
    expect(r.className).toContain('ani-src-timer');
    expect(r.editable).toBe(false);
  });
  it('locks fixed blocks against drag and resize', () => {
    const ev = buildTimelineEvents({ planBlocks: plan, recorded: [], projects });
    const f = ev.find((e) => e.id === 'plan:fixed')!;
    expect(f.startEditable).toBe(false);
    expect(f.durationEditable).toBe(false);
    expect(f.extendedProps?.locked).toBe(true);
  });
  it('only shows superseded blocks with showOriginal, and dims blocks a proposal replaces', () => {
    const sup = [b('old', '10:00', '11:00')];
    const proposal = {
      id: 'p',
      summary: '',
      blocks: [{ ...b('g', '16:00', '17:00'), change: 'move' as const, replacesId: 'flex' }],
    };
    expect(
      buildTimelineEvents({ planBlocks: plan, recorded: [], superseded: sup, projects }).some(
        (e) => e.id === 'sup:old',
      ),
    ).toBe(false);
    const ev = buildTimelineEvents({
      planBlocks: plan,
      recorded: [],
      superseded: sup,
      showOriginal: true,
      proposal,
      projects,
    });
    expect(ev.find((e) => e.id === 'sup:old')?.className).toContain('ani-superseded');
    expect(ev.find((e) => e.id === 'ghost:g')?.className).toContain('ani-ghost');
    expect(ev.find((e) => e.id === 'plan:flex')?.className).toContain('ani-dimmed');
    // the original sits beside the current fixed block, not on top of it
    expect(ev.find((e) => e.id === 'sup:old')?.className).toContain('ani-trk-');
    expect(ev.find((e) => e.id === 'plan:fixed')?.className).toMatch(/ani-trk-\d-2/);
  });
});

describe('buildMonthSummaries / parseEventId', () => {
  it('sums plan and recorded (excluding unknown) per day', () => {
    const [s] = buildMonthSummaries(
      [b('a', '09:00', '10:00'), b('br', '13:00', '13:30', { kind: 'break' })],
      [
        {
          id: 'r',
          label: '',
          projectId: 'career',
          start: '2026-12-14T09:00:00',
          end: '2026-12-14T09:45:00',
          source: 'confirmed',
        },
        {
          id: 'u',
          label: '',
          projectId: null,
          start: '2026-12-14T09:45:00',
          end: '2026-12-14T10:00:00',
          source: 'unknown',
        },
      ],
      projects,
    );
    expect(s!.extendedProps!.summary).toMatchObject({ date: '2026-12-14', planMin: 60, recordedMin: 45 });
  });
  it('round-trips lane ids', () => {
    expect(parseEventId('rec:abc:1')).toEqual({ lane: 'recorded', id: 'abc:1' });
    expect(parseEventId('nope')).toBeNull();
  });
});
