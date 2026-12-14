import { describe, expect, it } from 'vitest';
import {
  AutoCapReachedError,
  createMemoryAutoCounter,
  createUsageGate,
  estimateAudioCost,
  estimateCost,
} from '@core/ai/index.js';

describe('cost math', () => {
  it('Anthropic: uncached + cache read + cache write + output', () => {
    // claude-opus-5-5: $4 in, $20 out, $0.20 cache read, $5 cache write per 1M
    const cost = estimateCost({
      model: 'claude-opus-5-5',
      input_tokens: 1_000_000 + 500_000 + 200_000, // total input
      cached_input_tokens: 500_000,
      cache_write_tokens: 200_000,
      output_tokens: 100_000,
    });
    // 1M*4 + 0.5M*0.2 + 0.2M*5 + 0.1M*20 = 4 + 0.1 + 1 + 2 = 7.1
    expect(cost).toBeCloseTo(7.1, 6);
  });

  it('OpenAI: cached tokens are part of input_tokens and billed at the cached rate', () => {
    // gpt-6.2-sol: $2 in, $0.10 cached, $10 out
    const cost = estimateCost({
      model: 'gpt-6.2-sol',
      input_tokens: 10_000,
      cached_input_tokens: 4_000,
      cache_write_tokens: 0,
      output_tokens: 1_000,
    });
    // 6000*2/1e6 + 4000*0.1/1e6 + 1000*10/1e6 = 0.012 + 0.0004 + 0.01
    expect(cost).toBeCloseTo(0.0224, 6);
  });

  it('small call rounds to micro-dollars', () => {
    expect(
      estimateCost({
        model: 'claude-opus-5-5',
        input_tokens: 100,
        output_tokens: 50,
        cached_input_tokens: 0,
        cache_write_tokens: 0,
      }),
    ).toBe(0.0014);
  });

  it('unknown model → null (never guessed)', () => {
    expect(
      estimateCost({
        model: 'mystery-1',
        input_tokens: 1,
        output_tokens: 1,
        cached_input_tokens: 0,
        cache_write_tokens: 0,
      }),
    ).toBeNull();
  });

  it('audio by the minute', () => {
    expect(estimateAudioCost('gpt-transcribe', 120)).toBeCloseTo(0.009, 6);
    expect(estimateAudioCost('claude-opus-5-5', 60)).toBeNull();
  });
});

describe('daily auto cap', () => {
  it('blocks auto at the cap, manual bypasses', async () => {
    let used = 0;
    const gate = createUsageGate({ countAutoRequestsToday: () => used, getDailyCap: () => 2 });
    expect(await gate.canAuto()).toBe(true);
    used = 2;
    expect(await gate.canAuto()).toBe(false);
    expect(await gate.remainingAuto()).toBe(0);
    await expect(gate.assertAllowed('auto')).rejects.toBeInstanceOf(AutoCapReachedError);
    await expect(gate.assertAllowed('manual')).resolves.toBeUndefined();
  });

  it('cap 0 disables auto processing; invalid cap falls back to 50', async () => {
    const off = createUsageGate({ countAutoRequestsToday: () => 0, getDailyCap: () => 0 });
    expect(await off.canAuto()).toBe(false);
    const bad = createUsageGate({ countAutoRequestsToday: () => 49, getDailyCap: () => Number.NaN });
    expect(await bad.remainingAuto()).toBe(1);
  });

  it('memory counter counts distinct request ids and rolls over by day', () => {
    let day = '2026-12-14';
    const c = createMemoryAutoCounter(() => day);
    c.record('a');
    c.record('a');
    c.record('b');
    expect(c.count()).toBe(2);
    day = '2026-12-15';
    expect(c.count()).toBe(0);
  });
});
