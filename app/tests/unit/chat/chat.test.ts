import { isNull } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initAi, resetAi } from '@core/ai/runtime';
import { setChatRuntime } from '@core/chat/bus';
import { decideRoute } from '@core/chat/send';
import { planBlocks, projects, tasks } from '@core/db/schema';
import { aiMessages } from '@core/db/tables/chat';
import { createTestEnv, expectOk, type TestEnv } from '../../helpers/db';
import { aText, aToolUse, anthropicMsg, mockFetch, type MockFetch } from '../ai/helpers/mockFetch';

let env: TestEnv;
let m: MockFetch;
beforeEach(() => {
  env = createTestEnv({ now: new Date('2026-12-14T04:00:00.000Z') }); // Mon 09:30 IST
  m = mockFetch();
  setChatRuntime({ bus: env.bus, db: env.db });
  initAi({ db: env.db, bus: env.bus, now: () => env.clock.now, deps: { fetch: m.fetch, maxRetries: 0 } });
});
afterEach(() => {
  resetAi();
  setChatRuntime(null);
  env.close();
});
const withKey = () => env.platform.secrets.set('anthropic.api_key', 'test-key');
const thread = async (id: string) => expectOk(await env.bus.run('chat_get_thread', { id }));
const liveTasks = () => env.db.select().from(tasks).where(isNull(tasks.deletedAt)).all();

describe('routing (local vs AI)', () => {
  const fb = { kind: 'fallback' as const, command: null, input: null };
  it('settings-only intents never reach the AI', () => {
    expect(decideRoute('back up my data now', fb)).toMatchObject({ kind: 'settings', section: 'backups' });
    expect(decideRoute('restore yesterday', fb)).toMatchObject({ kind: 'settings', section: 'backups' });
    expect(decideRoute('import my plan file', fb)).toMatchObject({
      kind: 'settings',
      section: 'import-export',
    });
    expect(decideRoute('set my OpenAI key', fb)).toMatchObject({ kind: 'settings', section: 'ai' });
  });
  it('parsed commands run locally; plan goes to the planner; the rest to the AI', () => {
    expect(
      decideRoute('add task x', { kind: 'command', command: 'create_task', input: { title: 'x' } }),
    ).toEqual({
      kind: 'local',
      command: 'create_task',
      input: { title: 'x' },
    });
    expect(
      decideRoute('plan my day', {
        kind: 'command',
        command: 'propose_schedule',
        input: { date: '2026-12-14' },
      }),
    ).toMatchObject({
      kind: 'plan',
      date: '2026-12-14',
    });
    expect(decideRoute('what should I do now?', fb)).toEqual({ kind: 'ai' });
  });

  it('"add task fix login 90m Learning" runs locally without a key and persists a task card', async () => {
    const out = expectOk(await env.bus.run('chat_send', { text: 'add task fix login 90m Learning' }));
    expect(out.route).toBe('local');
    expect(m.requests).toHaveLength(0);
    const [t] = liveTasks();
    expect(t).toMatchObject({ title: 'fix login', estimateMin: 90 });
    const learning = env.db
      .select()
      .from(projects)
      .all()
      .find((p) => p.name === 'Learning')!;
    expect(t!.projectId).toBe(learning.id);
    const { messages } = await thread(out.threadId);
    expect(messages.map((x) => x.role)).toEqual(['user', 'assistant']);
    expect(messages[1]).toMatchObject({ route: 'local', undone: false });
    expect(messages[1]!.cards[0]).toMatchObject({
      kind: 'rows',
      entity: 'task',
      rows: [{ id: t!.id, title: 'fix login' }],
    });
    expect(messages[1]!.undoToken).toBeTruthy();
  });

  it('no key → AI route answers with a one-click Settings card (no network)', async () => {
    const out = expectOk(await env.bus.run('chat_send', { text: 'what should I do now?' }));
    expect(m.requests).toHaveLength(0);
    const { messages } = await thread(out.threadId);
    expect(messages[1]!.cards[0]).toMatchObject({
      kind: 'settings',
      section: 'ai',
      title: 'Add a key in Settings',
    });
  });

  it('"plan my day" without a key falls back to the template proposal', async () => {
    const out = expectOk(await env.bus.run('chat_send', { text: 'plan my day' }));
    expect(out.route).toBe('local');
    const { messages } = await thread(out.threadId);
    expect(messages[1]!.cards[0]).toMatchObject({ kind: 'plan', status: 'pending' });
    expect(messages[1]!.text).toMatch(/template/);
  });
});

describe('AI turns, cards and undo', () => {
  it('tool calls become cards; the turn is one undo batch; the chip undoes it', async () => {
    withKey();
    m.push(
      anthropicMsg([aToolUse('t1', 'create_task', { title: 'Email Priya' })]),
      anthropicMsg([aText('Added.')]),
    );
    const out = expectOk(await env.bus.run('chat_send', { text: 'remind me to email Priya' }));
    expect(out.route).toBe('ai');
    const msg = (await thread(out.threadId)).messages[1]!;
    expect(msg.text).toBe('Added.');
    expect(msg.cards[0]).toMatchObject({ kind: 'rows', entity: 'task', rows: [{ title: 'Email Priya' }] });
    expect(liveTasks()).toHaveLength(1);
    expectOk(await env.bus.run('chat_card_action', { messageId: msg.id, action: 'undo' }));
    expect(liveTasks()).toHaveLength(0);
    expect((await thread(out.threadId)).messages[1]!.undone).toBe(true);
  });

  it('propose_schedule → plan card; Apply runs apply_schedule as the user; ⌘Z (undo) reverts it', async () => {
    withKey();
    const upserts = [
      { title: 'Learning login fix', startAt: '2026-12-14T09:30:00.000Z', endAt: '2026-12-14T11:00:00.000Z' },
    ];
    m.push(
      anthropicMsg([aToolUse('t1', 'propose_schedule', { date: '2026-12-14', upserts })]),
      anthropicMsg([aText('Here is the change.')]),
    );
    const out = expectOk(await env.bus.run('chat_send', { text: 'fit the login fix in this afternoon' }));
    const msg = (await thread(out.threadId)).messages[1]!;
    const card = msg.cards.find((c) => c.kind === 'plan')!;
    expect(card).toMatchObject({
      kind: 'plan',
      status: 'pending',
      changes: [{ op: 'add', title: 'Learning login fix' }],
    });
    expect(env.db.select().from(planBlocks).all()).toHaveLength(0);
    const applied = expectOk(
      await env.bus.run('chat_card_action', { messageId: msg.id, cardId: card.id, action: 'apply' }),
    );
    expect(applied.status).toBe('applied');
    expect(env.db.select().from(planBlocks).where(isNull(planBlocks.deletedAt)).all()).toHaveLength(1);
    expect((await thread(out.threadId)).messages[1]!.cards[0]).toMatchObject({ status: 'applied' });
    // ⌘Z: newest non-system batch is the apply, not a chat write
    const u = expectOk(await env.bus.run('undo', {}));
    expect(u.command).toBe('apply_schedule');
    expect(env.db.select().from(planBlocks).where(isNull(planBlocks.deletedAt)).all()).toHaveLength(0);
    expect((await thread(out.threadId)).messages[1]!.cards[0]).toMatchObject({
      status: 'applied',
      undone: true,
    });
  });

  it('a gated apply_schedule from the AI becomes a plan card that resolves the confirmation', async () => {
    withKey();
    const upserts = [
      { title: 'Deep work', startAt: '2026-12-14T09:30:00.000Z', endAt: '2026-12-14T10:30:00.000Z' },
    ];
    m.push(anthropicMsg([aToolUse('t1', 'apply_schedule', { upserts })]), anthropicMsg([aText('Approve?')]));
    const out = expectOk(await env.bus.run('chat_send', { text: 'put deep work at 3pm and apply' }));
    const msg = (await thread(out.threadId)).messages[1]!;
    const card = msg.cards[0]!;
    expect(card).toMatchObject({ kind: 'plan', confirmationId: expect.any(String), status: 'pending' });
    expect(env.db.select().from(planBlocks).all()).toHaveLength(0);
    const r = expectOk(
      await env.bus.run('chat_card_action', { messageId: msg.id, cardId: card.id, action: 'apply' }),
    );
    expect(r.status).toBe('applied');
    expect(env.db.select().from(planBlocks).where(isNull(planBlocks.deletedAt)).all()).toHaveLength(1);
  });

  it('navigate is a client action + link card', async () => {
    withKey();
    m.push(
      anthropicMsg([
        aToolUse('t1', 'navigate', { page: 'timeline', timelineView: 'week', date: '2026-12-14' }),
      ]),
      anthropicMsg([aText('Opened.')]),
    );
    const out = expectOk(await env.bus.run('chat_send', { text: 'show me this week' }));
    expect(out.uiActions).toEqual([{ type: 'navigate', path: '/timeline?view=week&date=2026-12-14' }]);
  });
});

describe('thread persistence', () => {
  it('history is sent back to the model; threads list, rename, search and delete', async () => {
    withKey();
    m.push(anthropicMsg([aText('Hello Alex.')]), anthropicMsg([aText('Second.')]));
    const a = expectOk(await env.bus.run('chat_send', { text: 'hello there' }));
    expectOk(await env.bus.run('chat_send', { threadId: a.threadId, text: 'and again' }));
    const second = m.requests[1]!.body;
    expect(JSON.stringify(second.messages)).toContain('Hello Alex.');
    const list = expectOk(await env.bus.run('chat_list_threads', {}));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ title: 'hello there', messageCount: 4, preview: 'Second.' });
    expectOk(
      await env.bus.run('chat_thread_action', { action: 'rename', id: a.threadId, title: 'Greetings' }),
    );
    expect(expectOk(await env.bus.run('chat_list_threads', { query: 'Second' }))[0]!.title).toBe('Greetings');
    const hits = expectOk(await env.bus.run('search_history', { query: 'Hello Alex' })).hits;
    expect(hits.some((h) => h.ref_type === 'ai_message' && h.title === 'Chat: Greetings')).toBe(true);
    // chat writes are system: ⌘Z has nothing to undo
    const u = await env.bus.run('undo', {});
    expect(u.ok ? null : u.error.code).toBe('nothing_to_undo');
    expectOk(await env.bus.run('chat_thread_action', { action: 'delete', id: a.threadId }));
    expect(expectOk(await env.bus.run('chat_list_threads', {}))).toHaveLength(0);
    expect(env.db.select().from(aiMessages).all()).toHaveLength(4);
  });

  it('attach captures to the Inbox and posts an inbox card', async () => {
    const out = expectOk(
      await env.bus.run('chat_attach', {
        data: new TextEncoder().encode('notes'),
        originalName: 'notes.txt',
        mime: 'text/plain',
      }),
    );
    const { messages } = await thread(out.threadId);
    expect(messages[1]!.cards[0]).toMatchObject({ kind: 'inbox', inboxItemId: out.inboxItemId });
  });
});
