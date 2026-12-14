import { describe, expect, it } from 'vitest';
import * as logic from '@core/logic/index';

describe('public API', () => {
  it('exports every module entry point', () => {
    for (const name of [
      'insertInterval',
      'minutesInRange',
      'mergeRanges',
      'subtractRanges',
      'trackingCoverage',
      'planMatch',
      'untracked',
      'deviationEvents',
      'careerShare',
      'weeklyCareerShare',
      'goalEffort',
      'goalResult',
      'estimateAccuracy',
      'isWithinWorkingHours',
      'nextCheckinDue',
      'dueSlotsBetween',
      'decideCheckins',
      'buildCheckinPrefill',
      'reconcileAfterGap',
      'validateSchedule',
      'freeSlots',
      'rankTasks',
      'scoreTask',
      'parsePalette',
      'extractionFingerprint',
    ]) {
      expect(typeof (logic as Record<string, unknown>)[name], name).toBe('function');
    }
  });
});
