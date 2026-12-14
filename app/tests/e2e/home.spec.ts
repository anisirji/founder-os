import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { skipOnboarding } from './launch';

/**
 * DECISIONS §24 AI-native Home. Frozen clock (Mon 09:50 IST) and a scripted Anthropic provider
 * (ANI_AI_MOCK); no real keys. Screenshots go to app/.tmp/screenshots/ for visual review.
 */
const APP_DIR = resolve(__dirname, '../..');
const SHOTS = join(APP_DIR, '.tmp', 'screenshots');
const START = '2026-12-14T04:20:00.000Z';

let app: ElectronApplication;
let page: Page;
let dataDir: string;
let mockDir: string;

const usage = {
  input_tokens: 900,
  output_tokens: 60,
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

test.beforeAll(async () => {
  const root = join(APP_DIR, '.tmp', 'e2e');
  mkdirSync(root, { recursive: true });
  mkdirSync(SHOTS, { recursive: true });
  dataDir = mkdtempSync(join(root, 'data-'));
  mockDir = mkdtempSync(join(APP_DIR, '.tmp', 'ai-mock-'));
  const mockFile = join(mockDir, 'mock.json');
  writeFileSync(
    mockFile,
    JSON.stringify([
      // turn 1: "Fit the Learning login fix in at 3pm" → propose_schedule → answer
      {
        match: 'propose_schedule',
        response: toolUse('tu_1', 'propose_schedule', {
          date: '2026-12-14',
          upserts: [
            {
              title: 'Learning login fix',
              startAt: '2026-12-14T09:30:00.000Z',
              endAt: '2026-12-14T11:00:00.000Z',
            },
          ],
          reason: 'Fit the login fix in the afternoon',
        }),
      },
      {
        match: 'api.anthropic.com',
        response: text(
          'I put the **Learning login fix** at 15:00–16:30, after your interview prep. Apply it if that works.',
        ),
      },
      // turn 2: "How am I doing on 60/40 this week?" → get_time_report → answer
      { match: 'api.anthropic.com', response: toolUse('tu_2', 'get_time_report', { period: 'week' }) },
      {
        match: 'api.anthropic.com',
        response: text(
          'Nothing is recorded yet this week, so there is no career share to compare with the 60% target.',
        ),
      },
    ]),
  );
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
  await page.setViewportSize({ width: 1440, height: 900 });
  await skipOnboarding(page);
});

test.afterAll(async () => {
  await app?.close();
  rmSync(dataDir, { recursive: true, force: true });
  rmSync(mockDir, { recursive: true, force: true });
});

const aiRequests = () =>
  app.evaluate(
    () => (globalThis as { __aniTest?: { ai?: { requests(): unknown[] } } }).__aniTest?.ai?.requests() ?? [],
  );
const liveBlocks = () =>
  page.evaluate(async () => {
    const r = await window.ani.run('get_day_plan', { date: '2026-12-14' });
    return r.ok ? (r.data as { blocks: { title: string }[] }).blocks.map((b) => b.title) : null;
  });
const lastAssistant = () => page.locator('[data-testid="ai-message"][data-role="assistant"]').last();
const sendText = async (t: string) => {
  const input = page.getByTestId('ai-input');
  await input.fill(t);
  await input.press('Enter');
};

test('Home is the default page: greeting, rail and suggested prompts', async () => {
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(page.getByTestId('nav-home')).toHaveClass(/bg-secondary/);
  await expect(page.getByTestId('page-title')).toHaveText(/^Good (morning|afternoon|evening)(, \w+)?\.$/);
  await expect(page.getByTestId('home-summary')).toContainText(/planned|nothing planned/i);
  const rail = page.getByTestId('home-rail');
  await expect(rail.getByTestId('today-now')).toBeVisible();
  await expect(rail.getByTestId('today-stat-line')).toBeVisible();
  await expect(page.getByTestId('chat-suggestion')).toHaveText([
    'Plan my day',
    'Continue my job search',
    'What should I do now?',
    'How am I doing on 60/40 this week?',
    'Log 3 applications',
    'What did I do last Wednesday at 3pm?',
  ]);
  await expect(page.getByTestId('ai-toggle')).toHaveCount(0); // Home is the chat; no side panel here
  await page.screenshot({ path: join(SHOTS, 'home-empty.png') });
});

test('"add task fix login 90m Learning" runs locally (no AI) and shows a task card', async () => {
  await sendText('add task fix login 90m Learning');
  const answer = lastAssistant();
  await expect(answer.getByTestId('chat-rows-card')).toHaveAttribute('data-entity', 'task');
  await expect(answer.getByTestId('chat-card-row')).toContainText('fix login');
  await expect(answer.getByTestId('chat-local-badge')).toBeVisible();
  expect(await aiRequests()).toEqual([]);
  const tasks = await page.evaluate(async () => {
    const r = await window.ani.run('list_tasks', { status: 'open' });
    return r.ok ? (r.data as { title: string; estimateMin: number }[]) : [];
  });
  expect(tasks).toEqual([expect.objectContaining({ title: 'fix login', estimateMin: 90 })]);
  // the task row opens Goals
  await answer.getByTestId('chat-card-row').locator('button').click();
  await expect(page.getByTestId('page-title')).toHaveText('Goals');
  await page.getByTestId('nav-home').click();
  await expect(page.locator('[data-testid="ai-message"]')).toHaveCount(2);
});

test('a mocked AI turn proposes a plan; Apply writes it; ⌘Z undoes it', async () => {
  await sendText('Fit the Learning login fix in at 3pm');
  const card = page.getByTestId('chat-plan-card').first();
  await expect(card).toHaveAttribute('data-state', 'pending');
  await expect(card).toContainText('Learning login fix');
  await expect(card).toContainText('15:00–16:30');
  await expect(lastAssistant()).toContainText('Apply it if that works');
  expect(await liveBlocks()).toEqual([]);

  await card.getByTestId('chat-plan-apply').click();
  await expect(card).toHaveAttribute('data-state', 'applied');
  await expect.poll(liveBlocks).toEqual(['Learning login fix']);

  // a report card for the screenshot (mocked get_time_report turn)
  await sendText('How am I doing on 60/40 this week?');
  await expect(lastAssistant().getByTestId('chat-report-card')).toBeVisible();
  await page.screenshot({ path: join(SHOTS, 'home-conversation.png') });

  // ⌘Z outside the composer undoes the newest user batch: the applied plan
  await page.getByTestId('home-summary').click();
  await page.keyboard.press('Meta+z');
  await expect.poll(liveBlocks).toEqual([]);
  await expect(card).toHaveAttribute('data-state', 'undone');
  const reqs = await aiRequests();
  expect(reqs.length).toBe(4);
});

test('rail timer: start and pause from Home', async () => {
  const rail = page.getByTestId('home-rail');
  await expect(rail.getByTestId('today-now')).toHaveAttribute('data-state', 'stopped');
  await rail.getByTestId('timer-start').click();
  const picker = rail.getByTestId('switch-picker');
  await picker.getByRole('combobox').selectOption({ label: 'fix login' });
  await picker.getByTestId('switch-submit').click();
  await expect(rail.getByTestId('today-now')).toHaveAttribute('data-state', 'running');
  await expect(rail.getByTestId('today-now-title')).toHaveText('fix login');
  await rail.getByTestId('timer-pause').click();
  await expect(rail.getByTestId('today-now')).toHaveAttribute('data-state', 'paused');
  await page.screenshot({ path: join(SHOTS, 'home-rail-timer.png') });
});

test('history: new chat, reopen the earlier one; the ⌘J panel shares the thread', async () => {
  await page.getByTestId('chat-new').click();
  await expect(page.getByTestId('chat-empty')).toBeVisible();
  await page.getByTestId('chat-history-toggle').click();
  const items = page.getByTestId('chat-history-item');
  await expect(items).toHaveCount(1);
  await items.first().locator('button').first().click();
  await expect(page.locator('[data-testid="ai-message"]')).toHaveCount(6);
  await page.getByTestId('nav-inbox').click();
  await page.locator('body').click();
  await page.keyboard.press('Meta+j');
  const panel = page.getByTestId('ai-panel');
  await expect(panel.locator('[data-testid="ai-message"]')).toHaveCount(6);
  await page.screenshot({ path: join(SHOTS, 'panel-shared-thread.png') });
  await page.keyboard.press('Meta+j');
});
