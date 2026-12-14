import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import worker from '@core/inbox/inbox.process.worker';
import { createJobRunner } from '@core/jobs/runner';
import { AutoCapReachedError, NeedsKeyError, StructuredOutputError } from '@core/ai/errors';
import type { AiService } from '@core/ai/service';
import { extractions, inboxItems, jobs, tasks } from '@core/db/schema';
import { expectOk } from '../../helpers/db';
import { PNG, WEBM } from '../capture/fixtures';
import { aText, anthropicMsg, mockFetch } from '../ai/helpers/mockFetch';
import { emptyExtraction, fakeAi, inboxEnv, realAi, type InboxEnv } from './helpers';

let env: InboxEnv;
beforeEach(() => {
  env = inboxEnv();
});
afterEach(() => env.cleanup());

const runner = () =>
  createJobRunner({ db: env.db, bus: env.bus, workers: [worker], clock: () => env.clock.now, log: () => {} });
const item = (id: string) => env.db.select().from(inboxItems).where(eq(inboxItems.id, id)).get()!;
const cards = (id: string) => env.db.select().from(extractions).where(eq(extractions.inboxItemId, id)).all();

const extraction = (titles: string[]) => ({
  ...emptyExtraction,
  tasks: titles.map((title) => ({
    title,
    next_action: null,
    done_when: null,
    project: 'Learning',
    goal: null,
    estimate_min: 90,
    priority: null,
    due_at: null,
    evidence: title,
  })),
});

function extractor(titles: string[], seen: unknown[] = []): Partial<AiService> {
  return {
    extractInbox: async (input, mode) => {
      seen.push({ input, mode });
      return { value: extraction(titles), usage: {} as never, repaired: false };
    },
  };
}

describe('inbox.process worker', () => {
  it('extracts proposed cards for a text item (auto mode) with project names resolved to ids', async () => {
    const seen: { input: { text?: string }; mode: string }[] = [];
    fakeAi(env, extractor(['Fix Learning login'], seen));
    const { id } = expectOk(await env.bus.run('capture_text', { text: 'Fix Learning login 90m' }));
    await runner().tick();
    expect(item(id)).toMatchObject({ status: 'ready', error: null });
    expect(seen[0]).toMatchObject({ mode: 'auto', input: { text: 'Fix Learning login 90m' } });
    const [c] = cards(id);
    const learning = expectOk(await env.bus.run('list_projects', {})).find((p) => p.name === 'Learning')!;
    expect(c).toMatchObject({ type: 'task', status: 'proposed' });
    expect(c!.payload).toMatchObject({
      title: 'Fix Learning login',
      projectId: learning.id,
      estimateMin: 90,
    });
    expect(env.db.select().from(jobs).get()!.status).toBe('done');
  });

  it('reprocessing skips cards whose fingerprint already exists (no duplicates)', async () => {
    fakeAi(env, extractor(['Fix login', 'Email Priya']));
    const { id } = expectOk(await env.bus.run('capture_text', { text: 'dump' }));
    const r = runner();
    await r.tick();
    const first = cards(id).find((c) => c.payload.title === 'Fix login')!;
    expectOk(await env.bus.run('accept_extraction', { id: first.id }));
    expectOk(await env.bus.run('process_inbox_item', { id }));
    await r.tick();
    expect(
      cards(id)
        .map((c) => c.payload.title)
        .sort(),
    ).toEqual(['Email Priya', 'Fix login']);
    expect(env.db.select().from(tasks).all()).toHaveLength(1);
  });

  it('audio without an OpenAI key → needs_key, no HTTP request; Retry after adding the key transcribes via OpenAI', async () => {
    env.platform.secrets.set('anthropic.api_key', 'test-anthropic');
    const m = mockFetch();
    realAi(env, m.fetch);
    const { id } = expectOk(await env.bus.run('capture_audio', { data: WEBM }));
    await runner().tick();
    expect(item(id).status).toBe('needs_key');
    expect(item(id).error).toMatch(/OpenAI API key/);
    expect(m.requests).toHaveLength(0);

    env.platform.secrets.set('openai.api_key', 'test-openai');
    m.push(
      { json: { text: 'Call Priya about the Learning demo', usage: { type: 'duration', seconds: 4 } } },
      anthropicMsg([aText(JSON.stringify(extraction(['Call Priya'])))]),
    );
    expectOk(await env.bus.run('process_inbox_item', { id }));
    await runner().tick();
    expect(m.requests[0]!.url).toContain('api.openai.com/v1/audio/transcriptions');
    expect(m.requests[1]!.url).toContain('api.anthropic.com');
    expect(item(id)).toMatchObject({ status: 'ready', transcript: 'Call Priya about the Learning demo' });
    expect(cards(id)).toHaveLength(1);
  });

  it('invalid structured output → failed with the error; the original is kept and Retry works', async () => {
    let fail = true;
    fakeAi(env, {
      extractInbox: async () => {
        if (fail) throw new StructuredOutputError('tasks: required', '{}');
        return { value: extraction(['Ok now']), usage: {} as never, repaired: false };
      },
    });
    const { id } = expectOk(await env.bus.run('capture_text', { text: 'x' }));
    await runner().tick();
    expect(item(id)).toMatchObject({ status: 'failed', rawText: 'x' });
    expect(item(id).error).toMatch(/expected shape/);
    expect(cards(id)).toHaveLength(0);
    fail = false;
    expectOk(await env.bus.run('process_inbox_item', { id }));
    await runner().tick();
    expect(item(id).status).toBe('ready');
  });

  it('cap reached on an auto job → back to new with a "Paused" note; a manual Process still runs', async () => {
    const modes: string[] = [];
    fakeAi(env, {
      extractInbox: async (_i, mode) => {
        modes.push(mode);
        if (mode === 'auto') throw new AutoCapReachedError(1);
        return { value: extraction(['Manual works']), usage: {} as never, repaired: false };
      },
    });
    const { id } = expectOk(await env.bus.run('capture_text', { text: 'x' }));
    await runner().tick();
    expect(item(id).status).toBe('new');
    expect(item(id).error).toMatch(/Paused/);
    expectOk(await env.bus.run('process_inbox_item', { id }));
    await runner().tick();
    expect(item(id).status).toBe('ready');
    expect(modes).toEqual(['auto', 'manual']);
  });

  it('a missing provider key for text extraction is also needs_key', async () => {
    fakeAi(env, {
      extractInbox: async () => {
        throw new NeedsKeyError('anthropic');
      },
    });
    const { id } = expectOk(await env.bus.run('capture_text', { text: 'x' }));
    await runner().tick();
    expect(item(id)).toMatchObject({ status: 'needs_key' });
    expect(item(id).error).toMatch(/Anthropic/);
  });

  it('images are read and extracted in one vision call', async () => {
    const seen: { input: { images?: unknown[] } }[] = [];
    fakeAi(env, extractor(['Reply to Rahul'], seen as unknown[]));
    const { id } = expectOk(await env.bus.run('capture_image', { data: PNG }));
    await runner().tick();
    expect(seen).toHaveLength(1);
    expect(seen[0]!.input.images).toHaveLength(1);
    expect(item(id).status).toBe('ready');
    expect(item(id).transcript).toContain('Reply to Rahul');
    expect(cards(id)).toHaveLength(1);
  });

  it('internal inbox commands refuse non-system actors', async () => {
    const { id } = expectOk(await env.bus.run('capture_text', { text: 'x' }));
    const res = await env.bus.run('inbox_set_status', { id, status: 'done' });
    expect(res.ok ? null : res.error.code).toBe('forbidden');
    const res2 = await env.bus.run('inbox_save_extractions', { inboxItemId: id, items: [] });
    expect(res2.ok ? null : res2.error.code).toBe('forbidden');
  });
});
