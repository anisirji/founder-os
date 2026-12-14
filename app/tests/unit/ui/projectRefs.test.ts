import { describe, expect, it } from 'vitest';
import { projectColor, toProjectRef } from '@ui/lib/projectRefs';

describe('project refs adapter', () => {
  it('maps default projects onto the single UI-kit palette', () => {
    expect(toProjectRef({ id: '01', name: 'Personal', area: 'business' })).toEqual({
      id: '01',
      name: 'Personal',
      area: 'business',
      colorKey: 'personal',
    });
    expect(toProjectRef({ id: '02', name: 'Career', area: 'career' }).colorKey).toBe('career');
    expect(toProjectRef({ id: '03', name: 'Side gig', area: 'business' }).colorKey).toBe('unknown');
    expect(projectColor({ name: 'Learning' })).toBe('var(--project-learning)');
  });

  it('keeps the palette slot of a renamed project through its stored default colour', () => {
    expect(toProjectRef({ id: '04', name: 'Acme Labs', area: 'business', color: '#4FB3A9' }).colorKey).toBe(
      'side',
    );
    expect(projectColor({ name: 'Night school', color: '#e06b5f' })).toBe('var(--project-learning)');
    expect(toProjectRef({ id: '05', name: 'Other', area: 'business', color: '#123456' }).colorKey).toBe(
      'unknown',
    );
  });
});
