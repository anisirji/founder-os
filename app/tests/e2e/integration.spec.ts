import { skipOnboarding } from './launch';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

/**
 * Cross-domain E2E after the phase 2 merge (inbox/AI → tasks/goals → tracking → timeline), with
 * ANI_TEST_HOOKS=1, a frozen main-process clock (ANI_TEST_NOW) and a scripted AI provider (ANI_AI_MOCK,
 * written after launch so the extraction can reference a goal created here). No real keys are touched.
 *
 * 1. Inbox capture → AI extraction (mock) → Accept card → the task is in the goal's task list (Goals).
 * 2. Start the timer from that task on Today → the 10:00 check-in is answered in the mini window →
 *    the Timeline recorded lane shows the task's time (list_activity).
 */
test.describe.configure({ mode: 'serial' });

const APP_DIR = resolve(__dirname, '../..');
const START = '2026-12-14T04:20:00.000Z'; // Mon 09:50 IST
const DAY = '2026-12-14';
const TASK = 'Fix Learning driver login';

let app: ElectronApplication;
let page: Page;
let dataDir: string;
let mockDir: string;
let mockFile: string;

test.beforeAll(async () => {
  const root = join(APP_DIR, '.tmp', 'e2e');
  mkdirSync(root, { recursive: true });
  dataDir = mkdtempSync(join(root, 'integ-'));
  mockDir = mkdtempSync(join(root, 'integ-mock-'));
  mockFile = join(mockDir, 'mock.json');
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  delete env.ELECTRON_RUN_AS_NODE;
  Object.assign(env, {
    ANI_DATA_DIR: dataDir,
    ANI_TEST_HOOKS: '1',
    ANI_TEST_NOW: START,
    ANI_AI_MOCK: mockFile,
  });
  app = await electron.launch({ args: [APP_DIR], cwd: APP_DIR, env });
  page = await app.firstWindow();
  await skipOnboarding(page);
});

test.afterAll(async () => {
  await app?.close();
  rmSync(dataDir, { recursive: true, force: true });
  rmSync(mockDir, { recursive: true, force: true });
});

/* eslint-disable @typescript-eslint/no-explicit-any */
const advance = (ms: number) => app.evaluate((_e, m) => (globalThis as any).__aniTest.clock.advance(m), ms);
const miniWindow = () => app.windows().find((w) => w.url().includes('/mini/checkin')) ?? null;
async function data<T>(name: string, input: unknown): Promise<T> {
  const res = await page.evaluate(([n, i]) => window.ani.run(n as never, i as never), [name, input] as const);
  if (!res.ok) throw new Error(`${name}: ${res.error.message}`);
  return res.data as T;
}

const anthropic = (text: string) => ({
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'claude-sonnet-5-5',
  content: [{ type: 'text', text }],
  stop_reason: 'end_turn',
  stop_sequence: null,
  usage: { input_tokens: 120, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
});

let goalId = '';
let taskId = '';
let learningId = '';

test('Inbox capture → AI extraction → Accept → task appears under its goal in Goals', async () => {
  const projects = await data<{ id: string; name: string }[]>('list_projects', {});
  learningId = projects.find((p) => p.name === 'Learning')!.id;
  const goal = await data<{ id: string }>('create_goal', {
    title: 'Ship Learning v2',
    projectId: learningId,
  });
  goalId = goal.id;
  const extraction = {
    tasks: [
      {
        title: TASK,
        next_action: null,
        done_when: null,
        project: 'Learning',
        goal: goalId,
        estimate_min: 45,
        priority: null,
        due_at: null,
        evidence: 'Fix Learning driver login 45m',
      },
    ],
    goals: [],
    events: [],
    updates: [],
  };
  writeFileSync(
    mockFile,
    JSON.stringify([{ match: 'api.anthropic.com', response: anthropic(JSON.stringify(extraction)) }]),
  );

  await page.getByTestId('nav-inbox').click();
  await page.getByTestId('inbox-input').fill('Fix Learning driver login 45m');
  await page.getByTestId('inbox-submit').click();
  await expect(page.getByTestId('inbox-item').first()).toHaveAttribute('data-state', 'ready');
  const card = page.getByTestId('extraction-card');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText(TASK);
  await card.getByTestId('extraction-accept').click();
  await expect(card).toHaveAttribute('data-state', 'accepted');

  const tasks = await data<{ id: string; title: string; goalId: string | null; projectId: string | null }[]>(
    'list_tasks',
    { search: 'driver login' },
  );
  expect(tasks).toEqual([expect.objectContaining({ title: TASK, goalId, projectId: learningId })]);
  taskId = tasks[0]!.id;

  await page.getByTestId('nav-goals').click();
  await page
    .locator(`[data-testid="goal-card"][data-id="${goalId}"]`)
    .getByRole('button', { name: 'Ship Learning v2', exact: true })
    .click();
  await expect(page.getByTestId('goal-detail')).toContainText(TASK);
});

test('start the timer from the task → answer the check-in → the Timeline recorded lane shows it', async () => {
  await page.getByTestId('nav-home').click();
  await page.getByTestId('timer-start').click();
  const picker = page.getByTestId('switch-picker');
  await picker.getByRole('combobox').selectOption(`t:${taskId}`);
  await picker.getByTestId('switch-submit').click();
  await expect(page.getByTestId('today-now')).toHaveAttribute('data-state', 'running');
  await expect(page.getByTestId('today-now-title')).toHaveText(TASK);

  // 09:50 → 10:05: the 10:00 check-in becomes due and opens the mini window
  await advance(15 * 60_000);
  await expect(page.getByTestId('today-checkin')).toHaveAttribute('data-state', 'pending');
  await expect.poll(() => !!miniWindow()).toBe(true);
  await miniWindow()!.getByTestId('checkin-confirm').click();
  await expect(page.getByTestId('today-checkin')).toHaveCount(0);

  await page.getByTestId('timer-stop').click();
  await expect(page.getByTestId('today-now')).toHaveAttribute('data-state', 'stopped');

  const { intervals } = await data<{
    intervals: { id: string; taskId: string | null; projectId: string | null; provisional: boolean }[];
  }>('list_activity', { from: '2026-12-13T18:30:00.000Z', to: '2026-12-14T18:30:00.000Z' });
  const mine = intervals.filter((i) => i.taskId === taskId && !i.provisional);
  expect(mine.length).toBeGreaterThan(0);

  // The renderer's "today" is the real date; step the day view to the frozen test day.
  await page.getByTestId('nav-timeline').click();
  await page.getByTestId('timeline-view-day').click();
  await expect(page.locator('[data-testid="timeline-day"]')).toHaveCount(1);
  const lane = page.locator(`[data-testid="timeline-day"][data-date="${DAY}"]`);
  const real = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  const diff = Math.round((Date.parse(real) - Date.parse(DAY)) / 86_400_000);
  for (let i = 0; i < Math.abs(diff); i++) {
    const before = await page.locator('[data-testid="timeline-day"]').getAttribute('data-date');
    await page.getByTestId(diff > 0 ? 'timeline-prev' : 'timeline-next').click();
    await expect(page.locator('[data-testid="timeline-day"]')).not.toHaveAttribute('data-date', before ?? '');
  }
  await expect(lane).toBeVisible();
  const seg = page.locator(`[data-testid="recorded-segment"][data-id="${mine[0]!.id}"]`);
  await expect(seg).toBeVisible();
  await expect(seg).toHaveAttribute('data-project', learningId);
});
