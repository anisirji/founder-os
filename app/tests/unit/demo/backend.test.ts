import sqlite3InitModule, { type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CommandResult } from '@shared/result';
import { createDemoRuntime, type DemoRuntime } from '@ui/demo/backend/runtime';
import { DEMO_PROJECTS } from '@ui/demo/backend/fixtures';

/**
 * The live demo runs the REAL core over SQLite WebAssembly (the same wasm build the page uses, Node flavour).
 * Clock: Wed 16 Dec 2026 10:10 in Berlin (mutable, so a test can move time forward).
 */
let sqlite3: Sqlite3Static;
const clock = { now: new Date('2026-12-16T09:10:00.000Z') };
let rt: DemoRuntime;

beforeAll(async () => {
  sqlite3 = await sqlite3InitModule();
});
afterEach(async () => {
  await rt?.close();
  clock.now = new Date('2026-12-16T09:10:00.000Z');
});

async function boot(snapshot?: Uint8Array) {
  rt = await createDemoRuntime({ sqlite3, snapshot, timeZone: 'Europe/Berlin', clock: () => clock.now });
  return rt;
}

function ok<T = Record<string, unknown>>(res: CommandResult<unknown>): T {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.data as T;
}

const run = async <T = Record<string, unknown>>(name: string, input: unknown = {}) =>
  ok<T>(await rt.run(name, input));

type Msg = {
  id: string;
  role: string;
  text: string;
  cards: Array<Record<string, unknown> & { kind: string; id: string }>;
};
async function chat(text: string): Promise<Msg> {
  const sent = await run<{ threadId: string }>('chat_send', { text });
  const thread = await run<{ messages: Msg[] }>('chat_get_thread', { id: sent.threadId });
  return thread.messages.at(-1)!;
}

describe('demo seed (fictional data for Alex, relative to the visitor clock)', () => {
  it('creates the demo projects, goals, tasks, history, jobs and an inbox capture with proposals', async () => {
    await boot();
    const projects = await run<Array<{ name: string }>>('list_projects');
    expect(projects.map((p) => p.name)).toEqual(DEMO_PROJECTS.map((p) => p.name));

    const goals = await run<Array<{ title: string }> | { goals: Array<{ title: string }> }>('list_goals');
    const goalTitles = (Array.isArray(goals) ? goals : goals.goals).map((g) => g.title);
    expect(goalTitles).toContain('Land a senior product engineer role');

    const tasks = await run<Array<{ title: string }> | { tasks: Array<{ title: string }> }>('list_tasks', {});
    expect((Array.isArray(tasks) ? tasks : tasks.tasks).length).toBeGreaterThanOrEqual(8);

    const prefs = await run<Record<string, unknown>>('get_preferences');
    expect(prefs['firstrun.completed']).toBe(true);
    expect(prefs['work.timezone']).toBe('Europe/Berlin');

    const plan = await run<{ blocks: Array<{ title: string; kind: string }> }>('get_day_plan', {});
    expect(plan.blocks.map((b) => b.title)).toContain('Northwind weekly sync');

    const week = await run<{ metrics: { recorded_work_min: number; career_share: { pct: number } | null } }>(
      'get_time_report',
      { period: 'week' },
    );
    expect(week.metrics.recorded_work_min).toBeGreaterThan(0);
    expect(week.metrics.career_share).not.toBeNull();

    const inbox = await run<Array<{ status: string; proposedCount: number }>>('list_inbox', {});
    expect(inbox).toHaveLength(1);
    expect(inbox[0]!.status).toBe('ready');
    expect(inbox[0]!.proposedCount).toBe(2);

    const apps = await run<
      Array<{ company: string; stage: string }> | { applications: Array<{ company: string }> }
    >('list_job_applications', {});
    const companies = (Array.isArray(apps) ? apps : apps.applications).map((a) => a.company);
    expect(companies).toEqual(expect.arrayContaining(['Globex', 'Initech', 'Vandelay Industries']));
  });

  it('has nothing to undo after seeding (the seed is actor system)', async () => {
    await boot();
    const res = await rt.run('undo', {});
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('nothing_to_undo');
  });

  it('contains no owner names, emails or hosts', async () => {
    await boot();
    const dump = new TextDecoder('latin1').decode(rt.snapshot());
    // Private strings live outside the repo (FOS_DENYLIST, default ../private/denylist.txt); generic checks always run.
    const banned = ['@gmail', ...privateDenylist()];
    for (const bad of banned) expect(dump).not.toContain(bad);
  });
});

describe('demo commands', () => {
  it('create / complete a task, then undo both steps', async () => {
    await boot();
    const t = await run<{ id: string }>('create_task', {
      title: 'Write the demo blog post',
      estimateMin: 30,
    });
    const done = await run<{ status: string }>('complete_task', { id: t.id });
    expect(done.status).toBe('done');
    await run('undo');
    const reopened = await run<{ item?: { status: string }; status?: string }>('get_record', {
      type: 'task',
      id: t.id,
    });
    expect(JSON.stringify(reopened)).toContain('"status":"todo"');
    await run('undo');
    const gone = await rt.run('get_record', { type: 'task', id: t.id });
    expect(gone.ok && JSON.stringify(gone.data).includes('"deletedAt":null')).toBe(false);
  });

  it('timer: start, pause, resume, stop', async () => {
    await boot();
    const next = await run<{ suggestion: { taskId: string } }>('get_next_action', {});
    const started = await run<{ session: { state: string } }>('start_session', {
      taskId: next.suggestion.taskId,
    });
    expect(started.session.state).toBe('running');
    clock.now = new Date(clock.now.getTime() + 20 * 60_000);
    expect((await run<{ session: { state: string } }>('pause_session')).session.state).toBe('paused');
    expect((await run<{ session: { state: string } }>('resume_session')).session.state).toBe('running');
    clock.now = new Date(clock.now.getTime() + 10 * 60_000);
    expect((await run<{ session: { state: string } }>('stop_session')).session.state).toBe('stopped');
    const cur = await run<{ session: unknown }>('get_current_session');
    expect(cur.session).toBeNull();
  });

  it('answers a due check-in', async () => {
    await boot();
    clock.now = new Date('2026-12-16T09:40:00.000Z');
    await rt.tick();
    let pending = await run<{ checkin: { id: string } | null }>('get_pending_checkin');
    if (!pending.checkin) {
      clock.now = new Date('2026-12-16T10:05:00.000Z');
      await rt.tick();
      pending = await run<{ checkin: { id: string } | null }>('get_pending_checkin');
    }
    expect(pending.checkin).not.toBeNull();
    await run('record_checkin', { checkinId: pending.checkin!.id, kind: 'confirm' });
    expect((await run<{ checkin: unknown }>('get_pending_checkin')).checkin).toBeNull();
  });

  it('capture text → scripted extraction → accept creates the task', async () => {
    await boot();
    const cap = await run<{ id?: string; item?: { id: string } }>('capture_text', {
      text: 'Email the Initech recruiter about the onsite 20m',
    });
    const id = cap.item?.id ?? cap.id!;
    await rt.jobs.tick();
    const item = await run<{
      item: { status: string };
      extractions: Array<{ id: string; payload: { title?: string; project?: string | null } }>;
    }>('get_inbox_item', { id });
    expect(item.item.status).toBe('ready');
    expect(item.extractions).toHaveLength(1);
    expect(JSON.stringify(item.extractions[0])).toContain('Email the Initech recruiter about the onsite');
    expect(JSON.stringify(item.extractions[0])).toContain('Career');
    await run('accept_extraction', { id: item.extractions[0]!.id });
    const tasks = JSON.stringify(await run('list_tasks', {}));
    expect(tasks).toContain('Email the Initech recruiter about the onsite');
  });

  it('applies a schedule proposal (plan card Apply) and undoes it', async () => {
    await boot();
    const before = (await run<{ blocks: unknown[] }>('get_day_plan', {})).blocks.length;
    const msg = await chat('Plan my day');
    const card = msg.cards.find((c) => c.kind === 'plan')!;
    expect(card).toBeDefined();
    await run('chat_card_action', { messageId: msg.id, cardId: card.id, action: 'apply' });
    const after = (await run<{ blocks: unknown[] }>('get_day_plan', {})).blocks.length;
    expect(after).toBeGreaterThan(before);
    await run('undo');
    expect((await run<{ blocks: unknown[] }>('get_day_plan', {})).blocks.length).toBe(before);
  });

  it('adds a job application and moves it to the next stage', async () => {
    await boot();
    const app = await run<{ id: string; stage: string }>('create_job_application', {
      company: 'Umbrella Analytics',
      role: 'Product Engineer',
      stage: 'applied',
    });
    const moved = await run<{ stage: string }>('update_job_application', { id: app.id, stage: 'screen' });
    expect(moved.stage).toBe('screen');
    await run('undo');
    const back = await run<{ application?: { stage: string }; stage?: string }>('get_job_application', {
      id: app.id,
    });
    expect(JSON.stringify(back)).toContain('"stage":"applied"');
  });

  it('emits db:changed for writes (the UI refreshes from it)', async () => {
    await boot();
    const seen: string[] = [];
    rt.events.onAny((e, p) => {
      if (e === 'db:changed') seen.push((p as { command: string }).command);
    });
    await run('create_task', { title: 'Something' });
    expect(seen).toContain('create_task');
  });
});

describe('scripted AI (suggested prompts → real cards)', () => {
  it.each([
    ['Plan my day', 'plan'],
    ['What should I do now?', 'rows'],
    ['How am I doing on 60/40 this week?', 'report'],
    ['Continue my job search', 'job_briefing'],
    ['What did I do last Wednesday at 3pm?', 'rows'],
    ['add task Call the accountant 15m', 'rows'],
    ['Log 3 applications', 'done'],
  ])('%s → %s card', async (text, kind) => {
    await boot();
    const msg = await chat(text);
    expect(msg.cards.map((c) => c.kind)).toContain(kind);
    expect(msg.text.length).toBeGreaterThan(5);
  });

  it('free-form prompts get the Demo mode card', async () => {
    await boot();
    const msg = await chat('Write me a haiku about deadlines');
    const card = msg.cards.find((c) => c.kind === 'settings');
    expect(card?.body).toMatch(/Demo mode/);
  });

  it('plans the next workday when today is over', async () => {
    clock.now = new Date('2026-12-16T21:30:00.000Z');
    await boot();
    const msg = await chat('Plan my day');
    const card = msg.cards.find((c) => c.kind === 'plan');
    expect(card?.date).toBe('2026-12-17');
    expect(msg.text).toMatch(/tomorrow/);
  });
});

describe('persistence and reset', () => {
  it('a snapshot restores the same data, including the visitor’s changes', async () => {
    await boot();
    const t = await run<{ id: string }>('create_task', { title: 'Survives a reload' });
    const snap = rt.snapshot();
    await rt.close();
    await boot(snap);
    expect(JSON.stringify(await run('list_tasks', {}))).toContain('Survives a reload');
    // undo history survives too
    await run('undo');
    const res = await rt.run('get_record', { type: 'task', id: t.id });
    expect(res.ok && JSON.stringify(res.data).includes('"deletedAt":null')).toBe(false);
  });

  it('a fresh boot (reset) has none of the visitor’s changes', async () => {
    await boot();
    await run('create_task', { title: 'Gone after reset' });
    await rt.close();
    await boot();
    expect(JSON.stringify(await run('list_tasks', {}))).not.toContain('Gone after reset');
  });
});

function privateDenylist(): string[] {
  const file = process.env.FOS_DENYLIST ?? resolve(__dirname, '../../../../private/denylist.txt');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.includes('@'));
}
