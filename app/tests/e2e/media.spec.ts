/**
 * README media: screenshots and short GIF tours of the real app, generated with the bundled example seed (the
 * fictional "Alex") and a scripted AI provider (ANI_AI_MOCK). Skipped unless FOS_MEDIA=1:
 *
 *   FOS_MEDIA=1 pnpm test:e2e media.spec.ts
 *
 * Output: ../docs/media/*.png and *.gif (dark theme). Needs ffmpeg on PATH. Uses the real clock; the app time zone is
 * chosen so that it is mid-morning "now", so the example day looks the same whenever this runs. Review every image
 * by eye before committing it.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  _electron as electron,
  chromium,
  expect,
  test,
  type Browser,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

/* eslint-disable @typescript-eslint/no-explicit-any */
const APP_DIR = resolve(__dirname, '../..');
const OUT = resolve(APP_DIR, '..', 'docs', 'media');
const WORK = join(APP_DIR, '.tmp', 'media');
const DESKTOP = { width: 1280, height: 800 };

test.skip(!process.env.FOS_MEDIA, 'media generation runs only with FOS_MEDIA=1');
test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

let app: ElectronApplication;
let page: Page;
let dataDir: string;
let mockFile: string;
let tz: string;
let browser: Browser | undefined;

// ---------------------------------------------------------------------------------------------- time zone & times

/** A time zone where it is mid-morning right now, so the example day has a past, a now and a rest-of-day. */
function morningZone(): string {
  const zones = [
    'Pacific/Honolulu',
    'America/Anchorage',
    'America/Los_Angeles',
    'America/Denver',
    'America/Chicago',
    'America/New_York',
    'America/Halifax',
    'America/Sao_Paulo',
    'America/Noronha',
    'Atlantic/Azores',
    'Europe/London',
    'Europe/Berlin',
    'Europe/Athens',
    'Europe/Istanbul',
    'Asia/Dubai',
    'Asia/Karachi',
    'Asia/Dhaka',
    'Asia/Bangkok',
    'Asia/Singapore',
    'Asia/Tokyo',
    'Australia/Brisbane',
    'Pacific/Noumea',
    'Pacific/Fiji',
  ];
  const now = new Date();
  const hourIn = (z: string) => {
    const [h, m] = formatInTimeZone(now, z, 'HH:mm').split(':').map(Number);
    return h! + m! / 60;
  };
  return zones.reduce((best, z) => (Math.abs(hourIn(z) - 10.3) < Math.abs(hourIn(best) - 10.3) ? z : best));
}
const today = () => formatInTimeZone(new Date(), tz, 'yyyy-MM-dd');
const at = (date: string, hhmm: string) => fromZonedTime(`${date} ${hhmm}:00`, tz).toISOString();
const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// ---------------------------------------------------------------------------------------------- app helpers

type RunResult = { ok: true; data: unknown } | { ok: false; error: { code: string; message: string } };
async function run<T = any>(name: string, input: unknown, p: Page = page): Promise<T> {
  const r = (await p.evaluate(([n, i]) => window.ani.run(n as never, i as never), [
    name,
    input,
  ] as const)) as RunResult;
  if (!r.ok) throw new Error(`${name} failed: ${r.error.code} ${r.error.message}`);
  return r.data as T;
}
async function asMcp<T = any>(name: string, input: unknown): Promise<T> {
  const r = (await app.evaluate(
    async (_e, [n, i]) => {
      await new Promise((ok) => setTimeout(ok, 0));
      return (globalThis as any).__aniTest.runAs('mcp', n, i);
    },
    [name, input] as const,
  )) as RunResult;
  if (!r.ok) throw new Error(`${name} (mcp) failed: ${r.error.code} ${r.error.message}`);
  return r.data as T;
}
const advance = (ms: number) => app.evaluate((_e, m) => (globalThis as any).__aniTest.clock.advance(m), ms);

async function settle(p: Page = page) {
  await expect(p.getByTestId('toaster').locator('[role="status"]')).toHaveCount(0, { timeout: 10_000 });
  await p.mouse.move(0, 0);
  await p.waitForTimeout(300);
}

/** Static screenshot: device pixels, scaled to at most 1600 px wide. */
async function still(name: string, p: Page = page, o: { width?: number; clip?: boolean } = {}) {
  await settle(p);
  const raw = join(WORK, `raw-${name}`);
  await p.screenshot({ path: raw });
  const w = o.width ?? 1600;
  execFileSync('ffmpeg', [
    '-y',
    '-loglevel',
    'error',
    '-i',
    raw,
    '-vf',
    `scale='min(${w},iw)':-2:flags=lanczos`,
    '-compression_level',
    '9',
    join(OUT, name),
  ]);
}

// ---------------------------------------------------------------------------------------------- GIF recorder

interface Frame {
  file: string;
  t: number;
}

/** Capture screenshots of `target` back to back while `fn` runs (≈8–12 fps), plus a short tail. */
async function record(name: string, target: Page, fn: () => Promise<void>, o: { tailMs?: number } = {}) {
  const dir = join(WORK, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const frames: Frame[] = [];
  let stop = false;
  let last: Buffer | null = null;
  const loop = (async () => {
    while (!stop) {
      const t = Date.now();
      let buf: Buffer;
      try {
        buf = await target.screenshot({ scale: 'css' });
      } catch {
        break;
      }
      if (last && buf.equals(last)) continue; // unchanged: the previous frame just lasts longer
      last = buf;
      const file = join(dir, `f${String(frames.length).padStart(4, '0')}.png`);
      writeFileSync(file, buf);
      frames.push({ file, t });
    }
  })();
  await fn();
  await target.waitForTimeout(o.tailMs ?? 1200);
  stop = true;
  await loop;
  frames.push({ file: frames.at(-1)!.file, t: Date.now() });
  return frames;
}

/** Sum of the GIF's frame delays (graphic control extensions), in seconds. */
function gifSeconds(file: string): number {
  const b = readFileSync(file);
  let total = 0;
  for (let i = b.indexOf(GCE); i >= 0; i = b.indexOf(GCE, i + 8)) total += b[i + 4]! | (b[i + 5]! << 8);
  return total / 100;
}
const GCE = Buffer.from([0x21, 0xf9, 0x04]);

/** Frames → GIF with per-frame durations (static stretches capped, total ≤ maxSec), palettegen/paletteuse. */
function gif(
  name: string,
  frames: Frame[],
  o: { width: number; maxSec?: number; pad?: [number, number]; cap?: number },
) {
  const maxSec = o.maxSec ?? 7.5;
  let durs = frames.slice(0, -1).map((f, i) => Math.min((frames[i + 1]!.t - f.t) / 1000, o.cap ?? 0.9));
  durs[durs.length - 1] = 1.6; // hold the final state
  const total = durs.reduce((a, b) => a + b, 0);
  if (total > maxSec) durs = durs.map((d) => (d * maxSec) / total);
  // A constant 12 fps numbered sequence, each frame repeated for its duration.
  const seq = join(WORK, `${name}-seq`);
  rmSync(seq, { recursive: true, force: true });
  mkdirSync(seq, { recursive: true });
  let n = 0;
  frames.slice(0, -1).forEach((f, i) => {
    for (let k = Math.max(1, Math.round(durs[i]! * 12)); k > 0; k--)
      copyFileSync(f.file, join(seq, `${String(n++).padStart(5, '0')}.png`));
  });
  const out = join(OUT, name);
  const mid = join(WORK, `${name}.mkv`);
  for (const [width, colors] of [
    [o.width, 160],
    [Math.round(o.width * 0.85), 128],
    [Math.round(o.width * 0.7), 96],
  ] as const) {
    const scale = o.pad
      ? `scale=${o.pad[0]}:${o.pad[1]}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${o.pad[0]}:${o.pad[1]}:(ow-iw)/2:(oh-ih)/2:color=0x101012,scale=${width}:-2:flags=lanczos`
      : `scale=${width}:-2:flags=lanczos`;
    // 1) frames → lossless CFR video (drops PNG side data that trips paletteuse), 2) video → GIF with its own
    // palette; the GIF encoder merges repeated frames into longer delays.
    const ff = (args: string[]) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args]);
    ff([
      '-framerate',
      '12',
      '-i',
      join(seq, '%05d.png'),
      '-vf',
      `${scale},format=rgb24`,
      '-c:v',
      'ffv1',
      mid,
    ]);
    ff([
      '-i',
      mid,
      '-vf',
      `split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
      '-loop',
      '0',
      out,
    ]);
    const secs = gifSeconds(out);
    if (secs > 8.05) throw new Error(`${name} runs ${secs}s (> 8 s)`);
    if (statSync(out).size <= 3 * 1024 * 1024) return;
  }
  throw new Error(`${name} is over 3 MB even at the smallest setting`);
}

// ---------------------------------------------------------------------------------------------- scripted AI

const usage = {
  input_tokens: 900,
  output_tokens: 80,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
};
const msg = (content: unknown[], stop = 'end_turn') => ({
  id: `msg_${Math.random().toString(36).slice(2)}`,
  type: 'message',
  role: 'assistant',
  model: 'claude-sonnet-5-5',
  content,
  stop_reason: stop,
  stop_sequence: null,
  usage,
});
const toolUse = (id: string, name: string, input: unknown) =>
  msg([{ type: 'tool_use', id, name, input }], 'tool_use');
const text = (t: string) => msg([{ type: 'text', text: t }]);

/** Free [start, end) slots of `min` minutes today, after `fromHHMM`, not overlapping existing blocks. */
function freeSlots(
  blocks: { startAt: string; endAt: string }[],
  fromHHMM: string,
  min: number,
  count: number,
) {
  const out: { startAt: string; endAt: string }[] = [];
  const d = today();
  for (let m = Number(fromHHMM.slice(0, 2)) * 60; m + min <= 20 * 60 && out.length < count; m += 15) {
    const s = at(d, `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
    const e = new Date(Date.parse(s) + min * 60_000).toISOString();
    const clash = [...blocks, ...out].some((b) => b.startAt < e && s < b.endAt);
    if (!clash) out.push({ startAt: s, endAt: e });
  }
  return out;
}

async function writeMock() {
  const plan = await run<{ blocks: { id: string; title: string; startAt: string; endAt: string }[] }>(
    'get_day_plan',
    { date: today() },
  );
  const nowHHMM = formatInTimeZone(new Date(Date.now() + 30 * 60_000), tz, 'HH:00');
  const projects = await run<{ id: string; name: string }[]>('list_projects', {});
  const pid = (n: string) => projects.find((p) => p.name === n)!.id;
  const gym = plan.blocks.find((b) => b.title === 'Gym');
  const busy = plan.blocks.filter((b) => b !== gym);
  const [s1, s2, s3] = freeSlots(busy, nowHHMM, 45, 3);
  const upserts: unknown[] = [
    { title: 'Review pull requests', projectId: pid('Client work'), startAt: s1!.startAt, endAt: s1!.endAt },
    { title: 'Recruiter follow-ups', projectId: pid('Career'), startAt: s2!.startAt, endAt: s2!.endAt },
  ];
  if (gym && s3) upserts.push({ id: gym.id, startAt: s3.startAt, endAt: s3.endAt });
  const evidence = (s: string) => s;
  const extraction = {
    tasks: [
      {
        title: 'Fix the chart tooltip bug',
        next_action: 'Reproduce it on staging',
        done_when: null,
        project: 'Client work',
        goal: null,
        estimate_min: 30,
        priority: 2,
        due_at: null,
        evidence: evidence('fix the chart tooltip bug, 30 min'),
      },
      {
        title: 'Send Dana the invoice',
        next_action: null,
        done_when: null,
        project: 'Client work',
        goal: null,
        estimate_min: 15,
        priority: null,
        due_at: null,
        evidence: evidence('send Dana the invoice'),
      },
    ],
    goals: [],
    events: [
      {
        title: 'Call with Dana (Northwind)',
        start_at: at(addDays(today(), 3), '15:00').replace('.000Z', 'Z'),
        end_at: at(addDays(today(), 3), '15:30').replace('.000Z', 'Z'),
        project: 'Client work',
        kind: 'meeting',
        evidence: evidence('call Dana from Northwind on Thursday at 3'),
      },
    ],
    updates: [],
  };
  writeFileSync(
    mockFile,
    JSON.stringify([
      {
        match: 'Plan my day',
        response: toolUse('tu_plan', 'propose_schedule', {
          date: today(),
          upserts,
          reason: 'Fit the PR review and recruiter follow-ups in; gym moves to the evening',
        }),
      },
      {
        match: 'Plan my day',
        response: text(
          'Here is a plan for the rest of today: **Review pull requests** before lunch, **recruiter follow-ups** after the Northwind block, and the gym moves to the evening. Apply it if it works for you.',
        ),
      },
      { match: 'turn one inbox capture', response: text(JSON.stringify(extraction)) },
    ]),
  );
}

// ---------------------------------------------------------------------------------------------- setup

test.beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  rmSync(WORK, { recursive: true, force: true });
  mkdirSync(WORK, { recursive: true });
  dataDir = mkdtempSync(join(tmpdir(), 'founder-os-demo-'));
  mockFile = join(WORK, 'ai-mock.json');
  writeFileSync(mockFile, '[]');
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  delete env.ELECTRON_RUN_AS_NODE;
  tz = morningZone();
  // The renderer formats some times in the process time zone: run the app in the chosen zone.
  Object.assign(env, {
    ANI_DATA_DIR: dataDir,
    ANI_TEST_HOOKS: '1',
    ANI_AI_MOCK: mockFile,
    ANI_WEB_PORT: '0',
    TZ: tz,
    LANG: 'en_US.UTF-8',
  });
  app = await electron.launch({ args: [APP_DIR, '--lang=en-US'], cwd: APP_DIR, env });
  page = await app.firstWindow();
  await page.setViewportSize(DESKTOP);
  await page.waitForSelector('[data-testid="page-title"], [data-testid="onboarding"]');
  await run('set_preference', { key: 'ui.theme', value: 'dark' });
  await run('set_preference', { key: 'work.timezone', value: tz });
  await run('set_preference', { key: 'profile.name', value: 'Alex' });
  await run('set_preference', { key: 'firstrun.completed', value: true });
  await run('seed_import', { confirm: true });
  await seedLastWeek();
  await writeMock();
  await page.reload();
  await page.waitForSelector('[data-testid="page-title"]');
  await page.setViewportSize(DESKTOP);
});

test.afterAll(async () => {
  await browser?.close();
  await app?.close();
  rmSync(dataDir, { recursive: true, force: true });
});

/** Last week's plan and recorded time (as answered check-ins), so the weekly review has something to show. */
async function seedLastWeek() {
  const mon = addDays(today(), -7 - ((new Date(`${today()}T12:00:00Z`).getUTCDay() + 6) % 7));
  const day = [
    ['09:00', '11:00', 'Applications', 'Career', '09:00', '10:40'],
    ['11:00', '12:00', 'Interview prep', 'Career', '10:40', '12:00'],
    ['13:00', '14:00', 'Lunch', null, '13:00', '13:50'],
    ['14:00', '17:00', 'Northwind dashboard', 'Client work', '14:00', '17:30'],
    ['17:30', '18:30', 'Habit tracker beta', 'Side project', '17:30', '18:10'],
    ['19:00', '20:00', 'System design course', 'Learning', '19:10', '19:50'],
  ] as const;
  const ops: unknown[] = [];
  for (let i = 0; i < 5; i++) {
    const d = addDays(mon, i);
    for (const [ps, pe, title, project, rs, re] of day) {
      ops.push({
        op: 'create_block',
        data: {
          title,
          ...(project ? { project } : {}),
          kind: project ? 'flexible' : 'break',
          start_at: `${d}T${ps}`,
          end_at: `${d}T${pe}`,
        },
      });
      const skip = (i === 2 && project === 'Learning') || (i === 4 && project === 'Side project');
      if (skip) continue;
      const shift = i === 3 && project === 'Client work' ? '16:00' : re;
      ops.push({
        op: 'record_checkin',
        data: {
          period_start: `${d}T${rs}`,
          period_end: `${d}T${shift}`,
          label: title,
          ...(project ? { project } : {}),
          response_kind: project ? 'confirm' : 'break',
        },
      });
    }
  }
  const text = JSON.stringify({
    schema_version: '1.0',
    import_id: 'media-last-week',
    timezone: tz,
    operations: ops,
  });
  await run('apply_import', { text, fileName: 'last-week.anios.json' });
}

// ---------------------------------------------------------------------------------------------- flows

test('Home: add a task in the chat (local, no AI)', async () => {
  await page.getByTestId('nav-home').click();
  await expect(page.getByTestId('page-title')).toHaveText(/Alex/);
  await still('home.png');
  const frames = await record('chat-add-task', page, async () => {
    const input = page.getByTestId('ai-input');
    await input.click();
    await input.pressSequentially('add task review the Northwind PR 45m Client work', { delay: 35 });
    await page.waitForTimeout(300);
    await input.press('Enter');
    await expect(
      page.locator('[data-testid="ai-message"][data-role="assistant"]').last().getByTestId('chat-rows-card'),
    ).toBeVisible();
  });
  gif('chat-add-task.gif', frames, { width: 900 });
});

test('Plan my day → plan card → preview on the Timeline → apply', async () => {
  const frames = await record('plan-my-day', page, async () => {
    await page.getByTestId('chat-new').click();
    const input = page.getByTestId('ai-input');
    await input.click();
    await input.pressSequentially('Plan my day', { delay: 45 });
    await input.press('Enter');
    const card = page.getByTestId('chat-plan-card').last();
    await expect(card).toHaveAttribute('data-state', 'pending');
    await page.waitForTimeout(1200);
    await card.getByTestId('chat-plan-preview').click();
    await expect(page.getByTestId('ghost-block').first()).toBeVisible();
    await page.waitForTimeout(1400);
    await page.getByTestId('proposal-apply').click();
    await expect(page.getByTestId('proposal-diff')).toHaveCount(0);
  });
  gif('plan-my-day.gif', frames, { width: 900, maxSec: 8 });
  await still('timeline.png');
  await page.getByTestId('nav-home').click();
  await expect(page.getByTestId('chat-plan-card').last()).toBeVisible();
  await still('home-chat.png');
});

test('Timeline: a proposal as ghost blocks (two lanes: plan and recorded)', async () => {
  await page.getByTestId('nav-timeline').click();
  await page
    .getByTestId('timeline-today')
    .click()
    .catch(() => {});
  const blocks = (
    await run<{ blocks: { id: string; title: string; startAt: string; endAt: string }[] }>('get_day_plan', {
      date: today(),
    })
  ).blocks;
  const [slot] = freeSlots(blocks, formatInTimeZone(new Date(), tz, 'HH:00'), 30, 1);
  const last = [...blocks].sort((a, b) => a.startAt.localeCompare(b.startAt)).at(-1)!;
  const shift = (iso: string) => new Date(Date.parse(iso) + 30 * 60_000).toISOString();
  await run('propose_schedule', {
    date: today(),
    upserts: [
      ...(slot ? [{ title: 'Habit tracker: onboarding screens', ...slot }] : []),
      { id: last.id, startAt: shift(last.startAt), endAt: shift(last.endAt) },
    ],
    reason: 'Use the free time for the beta',
  });
  await expect(page.getByTestId('ghost-block').first()).toBeVisible();
  await still('timeline-proposal.png');
  await page.getByTestId('proposal-discard').click();
});

test('Inbox: capture → AI extraction → accept', async () => {
  await page.getByTestId('nav-inbox').click();
  const frames = await record('inbox-capture', page, async () => {
    const input = page.getByTestId('inbox-input');
    await input.click();
    await input.pressSequentially(
      'call Dana from Northwind on Thursday at 3, send Dana the invoice, and fix the chart tooltip bug, 30 min',
      { delay: 18 },
    );
    await page.getByTestId('inbox-submit').click();
    const cards = page.getByTestId('extraction-card');
    await expect(cards).toHaveCount(3, { timeout: 15_000 });
    await page.waitForTimeout(1000);
    await cards.first().getByTestId('extraction-accept').click();
    await expect(cards.first()).toHaveAttribute('data-state', /accepted|created/);
    await page.waitForTimeout(500);
  });
  gif('inbox-capture.gif', frames, { width: 900, maxSec: 8 });
  await still('inbox.png');
});

test('Goals and focus', async () => {
  await page.getByTestId('nav-goals').click();
  await expect(page.getByTestId('focus-panel')).toBeVisible();
  await still('goals.png');
});

test('Weekly review (last week)', async () => {
  await page.getByTestId('nav-timeline').click();
  await page.getByTestId('timeline-review').click();
  await page.getByTestId('review-period-week').click();
  await page.getByTestId('review-prev').click();
  await expect(page.getByTestId('review-chart-planned-vs-recorded')).toBeVisible();
  await page.waitForTimeout(800);
  await still('weekly-review.png');
});

test('Jobs: Today, an application, profile & rules', async () => {
  const o = await asMcp<{ opportunity: { id: string } }>('upsert_job_opportunity', {
    company: 'Globex',
    role: 'Senior backend engineer',
    url: 'https://jobs.example.com/globex/backend-123',
    location: 'Remote (Europe)',
    remoteMode: 'remote',
    locationEligibility: 'eligible',
    compensation: { min: 110_000, max: 135_000, currency: 'USD', period: 'year', basis: 'fixed' },
    fitNotes: 'Node + Postgres APIs and queues; matches the Northwind dashboard backend work.',
    agentId: 'codex',
    jobDescription:
      'Globex is hiring a senior backend engineer (remote, Europe). Node.js, PostgreSQL, queues.',
  });
  const g = await asMcp<{ id: string }>('create_job_application', {
    opportunityId: o.opportunity.id,
    stage: 'interview',
    appliedAt: addDays(today(), -6),
    nextAction: 'Prepare system design notes',
    nextActionDueAt: new Date(Date.now() + 3 * 3600_000).toISOString(),
    agentId: 'codex',
  });
  await asMcp('import_job_message', {
    sourceSystem: 'gmail',
    messageId: 'm-1',
    threadId: 't-1',
    sentAt: new Date(Date.now() - 3600_000).toISOString(),
    from: 'recruiting@globex.example',
    subject: 'Globex — next steps',
    summary: 'Recruiter asks for a 45-minute system design slot this week and your notice period.',
    excerpt: 'Hi Alex, could you share two slots for Thursday or Friday? Also, what is your notice period?',
    details: {
      questions: ['Notice period?'],
      deadlines: [{ what: 'Share two slots', dueAt: new Date(Date.now() + 86_400_000).toISOString() }],
    },
    applicationId: g.id,
    agentId: 'chatgpt',
  });
  const n = await asMcp<{ opportunity: { id: string } }>('upsert_job_opportunity', {
    company: 'Northwind Labs',
    role: 'Full-stack engineer',
    url: 'https://jobs.example.com/northwind/fs-77001',
    location: 'Remote',
    remoteMode: 'remote',
    agentId: 'codex',
  });
  const nApp = await asMcp<{ id: string }>('create_job_application', {
    opportunityId: n.opportunity.id,
    stage: 'ready',
    nextAction: 'Submit after review',
    agentId: 'codex',
  });
  await run('create_job_document', {
    kind: 'resume',
    title: 'Alex — Globex',
    markdown:
      '# Alex Rivera\nSenior backend engineer · alex@example.com\n\n## Experience\n- Built **event-driven APIs** serving 2M requests/day\n- Cut p95 latency by 40% with query tuning and caching\n\n## Skills\nTypeScript, Node.js, PostgreSQL, Redis, AWS\n',
    applicationId: g.id,
  });
  await asMcp('ask_profile_question', {
    question: 'Are you open to hybrid roles (two days a week in an office)?',
    field: 'answer:hybrid',
    agentId: 'codex',
  });
  await asMcp('record_job_handoff', {
    summary: 'Paused before Submit on Northwind Labs: waiting for your review of the cover letter.',
    resumePoint: 'Northwind Labs form step 2: attach résumé v1, then Submit',
    applicationId: nApp.id,
    agentId: 'codex',
  });
  await run('set_profile_fact', {
    contact: {
      name: 'Alex Rivera',
      headline: 'Senior backend engineer',
      email: 'alex@example.com',
      location: 'Lisbon',
    },
  });
  await run('set_profile_fact', {
    employment: {
      employer: 'Northwind (contract)',
      title: 'Backend engineer',
      startDate: '2024-03',
      highlights: ['Built the analytics dashboard API'],
    },
  });
  await run('set_profile_fact', { skills: { name: 'TypeScript', category: 'Languages', years: 7 } });

  await page.getByTestId('nav-jobs').click();
  await page.getByTestId('jobs-view-today').click();
  await expect(page.getByTestId('needs-you-item').first()).toBeVisible();
  await still('jobs-today.png');

  const frames = await record('jobs-tour', page, async () => {
    await page.getByTestId('jobs-view-applications').click();
    await expect(page.getByTestId('job-row')).toHaveCount(2);
    await page.waitForTimeout(900);
    await page.getByTestId('jobs-layout-board').click();
    await page.waitForTimeout(1200);
    await page.getByTestId('jobs-layout-list').click();
    await page.waitForTimeout(300);
    await page.getByTestId('job-row').filter({ hasText: 'Globex' }).click();
    await expect(page.getByTestId('job-detail')).toBeVisible();
    await page.waitForTimeout(1800);
    await page.getByTestId('jobs-view-profile').click();
    await page.waitForTimeout(1000);
  });
  gif('jobs-tour.gif', frames, { width: 900, maxSec: 8 });
  await page.getByTestId('jobs-view-applications').click();
  await page.getByTestId('job-row').filter({ hasText: 'Globex' }).click();
  await expect(page.getByTestId('job-detail')).toBeVisible();
  await still('jobs-application.png');
  await page.getByTestId('jobs-view-profile').click();
  await still('jobs-profile.png');
});

test('Settings: MCP and remote access', async () => {
  await run('set_preference', {
    key: 'mcp.remote',
    value: { enabled: false, mode: 'named', hostname: 'os.example.com', port: 7458, cloudflaredPath: null },
  });
  await page.getByTestId('nav-settings').click();
  await page.getByTestId('settings-tab-remote').click();
  await page.getByTestId('settings-section-mcp').scrollIntoViewIfNeeded();
  await page.evaluate(() =>
    document.querySelector('[data-testid="settings-section-mcp"]')?.scrollIntoView({ block: 'start' }),
  );
  await still('settings-mcp.png');
});

test('Web version on a phone', async () => {
  await page.getByTestId('nav-settings').click();
  await page.getByTestId('settings-tab-remote').click();
  const toggle = page.getByTestId('settings-web-toggle');
  await toggle.scrollIntoViewIfNeeded();
  await toggle.getByRole('switch').click();
  await expect(page.getByTestId('web-local-url')).toHaveText(/^http:\/\/localhost:\d+$/, { timeout: 15_000 });
  const base = (await page.getByTestId('web-local-url').textContent())!;
  browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme: 'dark',
    timezoneId: tz,
  });
  const web = await ctx.newPage();
  const cdp = await ctx.newCDPSession(web);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await web.goto(base);
  await expect(web.getByTestId('web-login')).toBeVisible();
  await page.getByTestId('web-pair-new').click();
  const code = (await page.getByTestId('web-pairing-code').textContent())!;
  await web.getByTestId('web-pair-code').fill(code);
  await web.getByTestId('web-pair-device').fill('Phone');
  await web.getByTestId('web-pair-submit').click();
  await expect(web.getByTestId('home')).toBeVisible({ timeout: 15_000 });
  await web.waitForTimeout(800);
  await still('web-phone.png', web, { width: 780 });

  const frames = await record('web-phone', web, async () => {
    await web.waitForTimeout(600);
    await web.getByTestId('bottom-nav-timeline').tap();
    await web.waitForTimeout(1500);
    await web.getByTestId('bottom-nav-goals').tap();
    await web.waitForTimeout(1300);
    await web.getByTestId('bottom-nav-jobs').tap();
    await web.waitForTimeout(1300);
    await web.getByTestId('bottom-nav-home').tap();
    await web.waitForTimeout(600);
  });
  gif('web-phone.gif', frames, { width: 360, maxSec: 8 });
  await page.getByTestId('nav-home').click();
});

test('Timer → hourly check-in in the mini window', async () => {
  // A slideshow of key moments (the mini window is a separate window, composited over the main one).
  const dir = join(WORK, 'checkin');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const shots: { file: string; sec: number }[] = [];
  const grab = async (p: Page, sec: number, scale: 'css' | 'device' = 'css') => {
    const file = join(dir, `s${shots.length}.png`);
    await p.screenshot({ path: file, scale });
    shots.push({ file, sec });
    return file;
  };
  const overlay = (base: string, mini: string, sec: number) => {
    const file = join(dir, `o${shots.length}.png`);
    execFileSync('ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-i',
      base,
      '-i',
      mini,
      '-filter_complex',
      '[0]eq=brightness=-0.2[b];[1]scale=560:-2:flags=lanczos[m];[b][m]overlay=W-w-28:60',
      file,
    ]);
    shots.push({ file, sec });
  };

  await page.getByTestId('nav-home').click();
  await page.getByTestId('chat-new').click();
  const rail = page.getByTestId('home-rail');
  await expect(rail.getByTestId('today-now')).toBeVisible();
  await settle();
  await grab(page, 1.0);
  await rail.getByTestId('timer-start').click();
  await page.waitForTimeout(300);
  const picker = rail.getByTestId('switch-picker');
  if (await picker.isVisible().catch(() => false)) await picker.getByTestId('switch-submit').click();
  await expect(rail.getByTestId('today-now')).toHaveAttribute('data-state', 'running');
  await settle();
  await still('today-rail.png');
  const running = await grab(page, 1.4);

  // Jump to just past the next full hour: the hourly check-in is due and the mini window opens.
  const now = Date.now();
  const next = Math.ceil((now + 60_000) / 3_600_000) * 3_600_000;
  await advance(next - now + 4 * 60_000);
  await expect
    .poll(() => app.windows().some((w) => w.url().includes('/mini/checkin')), { timeout: 15_000 })
    .toBe(true);
  const mini = app.windows().find((w) => w.url().includes('/mini/checkin'))!;
  await expect(mini.getByTestId('quick-checkin')).toBeVisible();
  await mini.waitForTimeout(500);
  await mini.screenshot({ path: join(OUT, 'checkin-mini.png') });
  const m1 = join(dir, 'm1.png');
  await mini.screenshot({ path: m1 });
  overlay(running, m1, 1.6);
  await mini.getByTestId('checkin-doing-text').fill('Sent 4 applications, one to go');
  await mini.getByTestId('checkin-confirm').hover();
  await mini.waitForTimeout(300);
  const m2 = join(dir, 'm2.png');
  await mini.screenshot({ path: m2 });
  overlay(running, m2, 1.6);
  await mini.getByTestId('checkin-confirm').click();
  await expect(page.getByTestId('today-checkin')).toHaveCount(0);
  await settle();
  await grab(page, 1.8);

  let t = 0;
  const frames: Frame[] = shots.map((sh) => {
    const f = { file: sh.file, t };
    t += sh.sec * 1000;
    return f;
  });
  frames.push({ file: shots.at(-1)!.file, t });
  gif('checkin.gif', frames, { width: 900, maxSec: 8, cap: 3 });
});
