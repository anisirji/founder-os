import { describe, expect, it } from 'vitest';
import { daySummary, greetingFor, localHour } from '@ui/pages/Home/summary';

describe('Home greeting (local, no AI)', () => {
  it('greets by local time of day', () => {
    expect(greetingFor(8, 'Alex')).toBe('Good morning, Alex.');
    expect(greetingFor(14, 'Alex')).toBe('Good afternoon, Alex.');
    expect(greetingFor(21, ' Alex ')).toBe('Good evening, Alex.');
    expect(greetingFor(8)).toBe('Good morning.');
    expect(greetingFor(8, '')).toBe('Good morning.');
    expect(localHour(new Date('2026-12-14T04:20:00Z'), 'Asia/Kolkata')).toBe(9);
  });

  it('one-line day summary: outcomes, planned career share, untracked', () => {
    expect(
      daySummary({
        outcomesOpen: 2,
        outcomesDone: 1,
        plannedMin: 480,
        plannedCareerPct: 62.4,
        careerTargetPct: 60,
        untrackedMin: 35,
        running: 'Interview prep',
      }),
    ).toBe(
      '1 of 3 outcomes done · 8h planned, 62% career (target 60%) · 35m untracked so far · now: Interview prep',
    );
    expect(
      daySummary({
        outcomesOpen: 0,
        outcomesDone: 0,
        plannedMin: 0,
        plannedCareerPct: null,
        careerTargetPct: 60,
        untrackedMin: 0,
        running: null,
      }),
    ).toBe('Nothing planned yet');
  });
});
