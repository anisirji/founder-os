import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { aiTestMockFromEnv } from '@core/ai/testMock';

const root = resolve(__dirname, '../../../.tmp');
let dir: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('ANI_AI_MOCK test hook', () => {
  it('is off unless ANI_TEST_HOOKS=1 and a file is given', () => {
    mkdirSync(root, { recursive: true });
    dir = mkdtempSync(join(root, 'mock-'));
    expect(aiTestMockFromEnv({})).toBeNull();
    expect(aiTestMockFromEnv({ ANI_AI_MOCK: 'x.json' })).toBeNull();
  });

  it('answers scripted requests in order by substring and records them', async () => {
    dir = mkdtempSync(join(root, 'mock-'));
    const file = join(dir, 'm.json');
    writeFileSync(file, JSON.stringify([{ match: 'anthropic', response: { ok: 1 } }]));
    const mock = aiTestMockFromEnv({ ANI_TEST_HOOKS: '1', ANI_AI_MOCK: file })!;
    const r1 = await mock.fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      body: JSON.stringify({ model: 'claude-sonnet-5-5' }),
    });
    expect(await r1.json()).toEqual({ ok: 1 });
    const r2 = await mock.fetch('https://api.anthropic.com/v1/messages', { method: 'POST', body: '{}' });
    expect(r2.status).toBe(400);
    expect(mock.requests).toEqual([
      { url: 'https://api.anthropic.com/v1/messages', model: 'claude-sonnet-5-5' },
      { url: 'https://api.anthropic.com/v1/messages', model: null },
    ]);
  });
});
