import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import aiService from '@core/ai/ai.service';
import { getAi } from '@core/ai/runtime';
import { eq } from 'drizzle-orm';
import { checkins } from '@core/db/schema';
import { newId } from '@core/db/ids';
import type { Runtime } from '@core/runtime';
import { inboxEnv, type InboxEnv } from './helpers';

let env: InboxEnv;
const saved = { hooks: process.env.ANI_TEST_HOOKS, mock: process.env.ANI_AI_MOCK };
beforeEach(() => {
  env = inboxEnv();
});
afterEach(() => {
  process.env.ANI_TEST_HOOKS = saved.hooks;
  process.env.ANI_AI_MOCK = saved.mock;
  if (saved.hooks === undefined) delete process.env.ANI_TEST_HOOKS;
  if (saved.mock === undefined) delete process.env.ANI_AI_MOCK;
  env.cleanup();
});

const flush = () => new Promise((r) => setTimeout(r, 50));

describe('ai service', () => {
  it('starts the singleton and adds one-line feedback when a check-in is answered', async () => {
    const file = join(env.platform.paths.userData, 'mock.json');
    writeFileSync(
      file,
      JSON.stringify([
        {
          match: 'api.anthropic.com',
          response: {
            id: 'msg_1',
            type: 'message',
            role: 'assistant',
            model: 'claude-sonnet-5-5',
            content: [{ type: 'text', text: '{"feedback":"Back on plan — DDIA next."}' }],
            stop_reason: 'end_turn',
            stop_sequence: null,
            usage: { input_tokens: 50, output_tokens: 10 },
          },
        },
      ]),
    );
    process.env.ANI_TEST_HOOKS = '1';
    process.env.ANI_AI_MOCK = file;
    const rt = { db: env.db, bus: env.bus, events: env.events } as unknown as Runtime;
    const stop = (await aiService.start({ rt, platform: env.platform })) as () => void;
    expect(getAi().bus).toBe(env.bus);

    const ts = env.clock.now.toISOString();
    const id = newId();
    env.db
      .insert(checkins)
      .values({
        id,
        createdAt: ts,
        updatedAt: ts,
        dueAt: ts,
        periodStart: ts,
        periodEnd: ts,
        rawText: 'DDIA',
      })
      .run();
    (env.events.emit as unknown as (e: string, p: unknown) => void)('checkin:answered', { checkinId: id });
    await flush();
    expect(env.db.select().from(checkins).where(eq(checkins.id, id)).get()!.aiFeedback).toBe(
      'Back on plan — DDIA next.',
    );
    stop();
    expect(() => getAi()).toThrow(/not running/);
  });
});
