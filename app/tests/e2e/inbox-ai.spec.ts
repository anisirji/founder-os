import { skipOnboarding } from './launch';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

/**
 * Inbox & AI E2E. Never touches real keys: no secrets are stored in the temp data dir, and AI calls in the
 * second suite go to the ANI_AI_MOCK scripted fetch (ANI_TEST_HOOKS=1).
 */
const APP_DIR = resolve(__dirname, '../..');

interface Launched {
  app: ElectronApplication;
  page: Page;
  close(): Promise<void>;
}

async function launch(extraEnv: Record<string, string> = {}): Promise<Launched> {
  const root = join(APP_DIR, '.tmp', 'e2e');
  mkdirSync(root, { recursive: true });
  const dataDir = mkdtempSync(join(root, 'data-'));
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  delete env.ELECTRON_RUN_AS_NODE;
  Object.assign(env, { ANI_DATA_DIR: dataDir }, extraEnv);
  const exe = process.env.ANI_E2E_EXECUTABLE;
  const app = await electron.launch({
    ...(exe ? { executablePath: exe, args: [] } : { args: [APP_DIR] }),
    cwd: APP_DIR,
    env,
  });
  const page = await app.firstWindow();
  await skipOnboarding(page);
  return {
    app,
    page,
    async close() {
      await app.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

// webm header bytes (EBML, doctype webm) padded to 128 bytes
const WEBM = [
  0x1a,
  0x45,
  0xdf,
  0xa3,
  0x9f,
  0x42,
  0x86,
  0x81,
  0x01,
  0x42,
  0x82,
  0x84,
  0x77,
  0x65,
  0x62,
  0x6d,
  0x42,
  0x87,
  ...new Array(110).fill(0),
];

test.describe('without AI keys', () => {
  let l: Launched;
  test.beforeAll(async () => {
    l = await launch();
  });
  test.afterAll(async () => {
    await l?.close();
  });

  test('a text capture appears instantly, then waits for a key with a link to Settings', async () => {
    const { page } = l;
    await page.getByTestId('nav-inbox').click();
    await expect(page.getByTestId('page-title')).toHaveText('Inbox');
    await page.getByTestId('inbox-input').fill('Fix Learning driver login 45m');
    await page.getByTestId('inbox-submit').click();
    const row = page.getByTestId('inbox-item').first();
    await expect(row).toHaveAttribute('data-kind', 'text');
    await expect(row).toHaveAttribute('data-state', 'needs_key');
    await expect(row.getByTestId('inbox-item-needs-key')).toContainText('Anthropic');
    await row.getByTestId('inbox-item-open-settings').click();
    await expect(page.getByTestId('page-title')).toHaveText('Settings');
    await expect(page.getByTestId('settings-section-ai')).toBeVisible();
  });

  test('audio without an OpenAI key stays needs_key (transcription always uses OpenAI)', async () => {
    const { page } = l;
    const res = await page.evaluate(
      (bytes) => window.ani.run('capture_audio', { data: new Uint8Array(bytes), originalName: 'voice.webm' }),
      WEBM,
    );
    expect(res.ok).toBe(true);
    await page.getByTestId('nav-inbox').click();
    const id = (res as { data: { id: string } }).data.id;
    const row = page.locator(`[data-testid="inbox-item"][data-id="${id}"]`);
    await expect(row).toHaveAttribute('data-state', 'needs_key');
    await expect(row.getByTestId('inbox-item-needs-key')).toContainText('OpenAI');
    await expect(row.getByTestId('inbox-item-retry')).toBeVisible();
  });

  test('Settings → AI shows the provider, key state and the transcription notice', async () => {
    const { page } = l;
    await page.getByTestId('nav-settings').click();
    await page.getByTestId('settings-tab-ai').click();
    const provider = page.getByTestId('settings-ai-provider');
    await expect(provider).toHaveAttribute('data-value', 'anthropic');
    await expect(page.getByTestId('settings-ai-key-anthropic')).toHaveAttribute('data-has-key', 'false');
    await expect(page.getByTestId('settings-ai-key-openai')).toHaveValue('');
    await expect(page.getByTestId('settings-ai-transcribe-notice')).toBeVisible();
    await expect(page.getByTestId('settings-ai-model-main')).toHaveValue('claude-sonnet-5-5');
    await expect(page.getByTestId('settings-ai-cap')).toHaveAttribute('data-value', '50');
    await expect(page.getByTestId('settings-ai-usage-today')).toHaveAttribute('data-value', '0');
    await provider.getByRole('radio', { name: 'OpenAI' }).click();
    await expect(provider).toHaveAttribute('data-value', 'openai');
    await expect(page.getByTestId('settings-ai-model-main')).toHaveValue('gpt-6.2-sol');
    await provider.getByRole('radio', { name: 'Claude (Anthropic)' }).click();
    await expect(provider).toHaveAttribute('data-value', 'anthropic');
  });

  test('the AI panel explains a missing key', async () => {
    const { page } = l;
    await page.locator('body').click();
    await page.keyboard.press('Meta+j');
    const panel = page.getByTestId('ai-panel');
    await expect(panel).toBeVisible();
    await panel.getByTestId('ai-input').fill('what is next?');
    await panel.getByTestId('ai-send').click();
    await expect(panel.locator('[data-testid="ai-message"][data-role="assistant"]').last()).toContainText(
      'API key',
    );
    await page.keyboard.press('Meta+j');
  });

  test('quick capture popup saves to the Inbox and hides', async () => {
    const { app, page } = l;
    const [popup] = await Promise.all([
      app.waitForEvent('window'),
      page.evaluate(() => window.ani.run('open_quick_capture', {})),
    ]);
    await popup.waitForSelector('[data-testid="quick-capture"]');
    await popup.getByTestId('quick-capture-input').fill('Call recruiter about Stripe');
    await popup.getByTestId('quick-capture-input').press('Enter');
    await expect
      .poll(() =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()
            .filter((w) => w.webContents.getURL().includes('/quick-capture'))
            .map((w) => w.isVisible()),
        ),
      )
      .toEqual([false]);
    await page.getByTestId('nav-inbox').click();
    await expect(
      page.getByTestId('inbox-item').filter({ hasText: 'Call recruiter about Stripe' }),
    ).toHaveCount(1);
    const status = await page.evaluate(() => window.ani.run('get_capture_status', {}));
    expect(status.ok && (status.data as { available: boolean }).available).toBe(true);
  });
});

test.describe('with a scripted AI provider (ANI_AI_MOCK)', () => {
  let l: Launched;
  let mockFile: string;
  const extraction = {
    tasks: [
      {
        title: 'Fix Learning driver login',
        next_action: null,
        done_when: null,
        project: 'Learning',
        goal: null,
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
  const anthropic = (text: string) => ({
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-5-5',
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: 120,
      output_tokens: 40,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
    },
  });

  test.beforeAll(async () => {
    const dir = mkdtempSync(join(APP_DIR, '.tmp', 'ai-mock-'));
    mockFile = join(dir, 'mock.json');
    writeFileSync(
      mockFile,
      JSON.stringify([
        { match: 'api.anthropic.com', response: anthropic(JSON.stringify(extraction)) },
        { match: 'api.anthropic.com', response: anthropic('Your next step is the Learning login fix.') },
      ]),
    );
    l = await launch({ ANI_TEST_HOOKS: '1', ANI_AI_MOCK: mockFile });
  });
  test.afterAll(async () => {
    await l?.close();
    rmSync(join(mockFile, '..'), { recursive: true, force: true });
  });

  test('capture → auto-processed → extraction card; Reject creates nothing and closes the item', async () => {
    const { page, app } = l;
    await page.getByTestId('nav-inbox').click();
    await page.getByTestId('inbox-input').fill('Fix Learning driver login 45m');
    await page.getByTestId('inbox-submit').click();
    const row = page.getByTestId('inbox-item').first();
    await expect(row).toHaveAttribute('data-state', 'ready');
    await expect(page.getByTestId('inbox-item-detail')).toBeVisible();
    const card = page.getByTestId('extraction-card');
    await expect(card).toHaveCount(1);
    await expect(card).toHaveAttribute('data-type', 'task');
    await expect(card).toHaveAttribute('data-state', 'proposed');
    await expect(card).toContainText('Fix Learning driver login');
    await card.getByTestId('extraction-reject').click();
    await expect(card).toHaveAttribute('data-state', 'rejected');
    await expect(page.getByTestId('inbox-item')).toHaveCount(0); // done items are hidden

    const reqs = await app.evaluate(() =>
      (globalThis as { __aniTest?: { ai: { requests(): unknown[] } } }).__aniTest!.ai.requests(),
    );
    expect(reqs).toEqual([{ url: expect.stringContaining('api.anthropic.com'), model: 'claude-sonnet-5-5' }]);
  });

  test('AI chat answers through the provider and the usage line updates', async () => {
    const { page } = l;
    await page.locator('body').click();
    await page.keyboard.press('Meta+j');
    const panel = page.getByTestId('ai-panel');
    await panel.getByTestId('ai-input').fill('what next?');
    await panel.getByTestId('ai-send').click();
    await expect(panel.locator('[data-testid="ai-message"][data-role="assistant"]').last()).toContainText(
      'Learning login fix',
    );
    await page.getByTestId('nav-settings').click();
    await page.getByTestId('settings-tab-ai').click();
    await expect(page.getByTestId('settings-ai-usage-today')).toHaveAttribute('data-value', '2');
  });
});
