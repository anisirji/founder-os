import { describe, expect, it } from 'vitest';
import type { PaletteAction } from '@ui/palette/define';
import { rankPalette } from '@ui/palette/rank';
import { paletteActions } from '@ui/palette/registry';

const act = (
  id: string,
  title: string,
  section: string,
  extra: Partial<PaletteAction> = {},
): PaletteAction => ({
  id,
  title,
  section,
  run: () => {},
  ...extra,
});

const first = (groups: ReturnType<typeof rankPalette>) => groups[0]?.actions[0]?.id;

describe('⌘K ranking (groups follow their best item)', () => {
  const statics = [
    act('app.toggle_ai', 'Toggle AI panel', 'App'),
    act('trackers.job_new', 'Log a job application…', 'Goals'),
    act('nav.today', 'Go to Today', 'Navigate'),
  ];

  it('puts the best-scoring item first even when its section comes later', () => {
    // cmdk alone keeps "App" (weak fuzzy match on "Toggle AI panel") above "Goals" and selects the wrong item
    const groups = rankPalette([], statics, 'log');
    expect(groups.map((g) => g.section)).toEqual(['Goals', 'App']);
    expect(first(groups)).toBe('trackers.job_new');
  });

  it('hides non-matching statics; empty query lists every static in registry order', () => {
    expect(rankPalette([], statics, 'today').flatMap((g) => g.actions.map((a) => a.id))).toEqual([
      'nav.today',
    ]);
    expect(rankPalette([], statics, '  ').flatMap((g) => g.actions.map((a) => a.id))).toEqual(
      statics.map((a) => a.id),
    );
  });

  it('parser actions outrank statics; fallbacks (order >= 500) stay visible but last', () => {
    const parsed = act('tasks.parsed_add', 'Add task: log in fix', 'Tasks', { order: 0 });
    const ask = act('ai.ask', 'Ask AI: log in fix', 'AI', { order: 900 });
    const groups = rankPalette([ask, parsed], statics, 'log');
    expect(first(groups)).toBe('tasks.parsed_add');
    expect(groups.at(-1)).toMatchObject({ section: 'AI' });
  });

  it('with the real registry, "log" selects "Log a job application…" first', () => {
    expect(first(rankPalette([], paletteActions, 'log'))).toBe('trackers.job_new');
    expect(first(rankPalette([], paletteActions, 'timeline'))).toBe('nav.timeline');
  });
});
