import { CalendarPlus, CalendarRange } from 'lucide-react';
import { defineAction, type PaletteCtx } from '../../palette/define';
import { useTimelineStore } from './store';

/** Fill from template: preview on the Timeline (ghost blocks + Apply / Discard). */
async function fill(ctx: PaletteCtx, scope: 'day' | 'week') {
  ctx.navigate('/timeline');
  try {
    const p = await ctx.run('propose_schedule', { scope });
    if (p.changeCount === 0) ctx.toast('Nothing to fill: no template or the free time is already planned.');
    else useTimelineStore.getState().setProposal(p, 'user');
  } catch (e) {
    ctx.toast((e as Error).message, 'error');
  }
}

export default [
  defineAction({
    id: 'plan.fill_day',
    title: 'Fill my day from template',
    section: 'Plan',
    icon: CalendarRange,
    keywords: ['template', 'plan', 'today'],
    run: (ctx) => fill(ctx, 'day'),
  }),
  defineAction({
    id: 'plan.fill_week',
    title: 'Fill my week from template',
    section: 'Plan',
    icon: CalendarPlus,
    keywords: ['template', 'plan', 'week'],
    run: (ctx) => fill(ctx, 'week'),
  }),
];
