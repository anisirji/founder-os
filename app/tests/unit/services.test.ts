import { describe, expect, it } from 'vitest';
import { defineService, startServices } from '@core/services';
import { memoryPlatform } from '@core/platform';
import type { Runtime } from '@core/runtime';

describe('services', () => {
  it('starts in order, survives failures, stops in reverse', async () => {
    const log: string[] = [];
    const ctx = { rt: {} as Runtime, platform: memoryPlatform() };
    const stop = await startServices(
      [
        defineService({
          id: 'b',
          order: 2,
          start: () => (log.push('start b'), () => void log.push('stop b')),
        }),
        defineService({
          id: 'bad',
          order: 1,
          start: () => {
            throw new Error('x');
          },
        }),
        defineService({
          id: 'a',
          order: 0,
          start: async () => (log.push('start a'), () => void log.push('stop a')),
        }),
      ],
      ctx,
    );
    await stop();
    expect(log).toEqual(['start a', 'start b', 'stop b', 'stop a']);
  });
});

describe('core service discovery', () => {
  it('a core service can use defineService without an import cycle (ai.service via @core/defineService)', async () => {
    const { discoverCoreServices } = await import('@core/services');
    expect(discoverCoreServices().map((d) => d.id)).toContain('ai');
  });
});
