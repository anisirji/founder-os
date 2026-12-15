import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { launchApp, type Launched } from './launch';

/**
 * Streaming AI replies (chat:stream) end to end, with the scripted ANI_AI_MOCK provider answering as a slow event
 * stream: the chat shows partial text and a "Using <tool>…" line before chat_send resolves, then the persisted
 * message replaces it. Once in the desktop window (phone width too) and once in the web version over /api/events.
 */
const APP_DIR = resolve(__dirname, '../..');
const SHOTS = join(APP_DIR, '.tmp', 'screenshots');
const FINAL = 'Your next step is the **Learning login fix**, then lunch at one.';

const message = (content: unknown[], stop = 'end_turn') => ({
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'claude-sonnet-5-5',
  content,
  stop_reason: stop,
  stop_sequence: null,
  usage: { input_tokens: 120, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
});

let mockDir: string;
let l: Launched | undefined;
let browser: Browser | undefined;

test.beforeEach(() => {
  mkdirSync(join(APP_DIR, '.tmp'), { recursive: true });
  mockDir = mkdtempSync(join(APP_DIR, '.tmp', 'ai-stream-'));
  writeFileSync(
    join(mockDir, 'mock.json'),
    JSON.stringify([
      {
        match: 'api.anthropic.com',
        response: message(
          [
            { type: 'text', text: 'Let me check your tasks.' },
            { type: 'tool_use', id: 'tu_1', name: 'list_tasks', input: {} },
          ],
          'tool_use',
        ),
        stream: { chunk: 4, delayMs: 60 },
      },
      {
        match: 'api.anthropic.com',
        response: message([{ type: 'text', text: FINAL }]),
        stream: { chunk: 4, delayMs: 150 },
      },
    ]),
  );
});
test.afterEach(async () => {
  await browser?.close();
  await l?.close();
  browser = undefined;
  l = undefined;
  rmSync(mockDir, { recursive: true, force: true });
});

const mockEnv = () => ({ ANI_TEST_HOOKS: '1', ANI_AI_MOCK: join(mockDir, 'mock.json') });

/**
 * Sends a message and checks the reply streams in before the command resolves, then is replaced once. The live
 * bubble's `data-state="streaming"` already means chat_send has not resolved (resolving marks it done); the web
 * test also watches the POST itself.
 */
async function expectStreamedReply(page: Page, shot: string, runPending: () => boolean = () => true) {
  const input = page.getByTestId('ai-input');
  await input.fill('what should I do now?');
  await input.press('Enter');

  const live = page.getByTestId('chat-live');
  await expect(live.getByTestId('chat-live-tool')).toHaveText('Using list tasks…');
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${shot}-tool.png`) });
  await expect(live.getByTestId('chat-live-text')).toContainText('Your next step');
  // partial: the end of the sentence has not arrived, the command is still running, no reply is persisted yet
  const snap = await live.evaluate((el) => ({
    state: el.getAttribute('data-state'),
    text: el.querySelector('[data-testid="chat-live-text"]')?.textContent ?? '',
    replies: document.querySelectorAll('[data-testid="ai-message"][data-role="assistant"]').length,
  }));
  expect(snap).toMatchObject({ state: 'streaming', replies: 0 });
  expect(snap.text).not.toContain('lunch at one.');
  expect(runPending()).toBe(true);
  await page.screenshot({ path: join(SHOTS, `${shot}-partial.png`) });
  await expect(live.getByTestId('chat-live-tool')).toHaveCount(0); // text resumed after the tool
  await expect(live.locator('strong')).toHaveText('Learning login fix'); // markdown while streaming

  // the persisted message replaces the streamed one (no duplicate)
  const reply = page.locator('[data-testid="ai-message"][data-role="assistant"]');
  await expect(reply).toHaveCount(1);
  await expect(reply).toContainText('Your next step is the Learning login fix, then lunch at one.');
  await expect(live).toHaveCount(0);
}

test('desktop: the AI reply streams into Home, with a tool line, then the final message (phone width)', async () => {
  l = await launchApp({ env: mockEnv() });
  const { page, app } = l;
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId('home')).toBeVisible();

  await expectStreamedReply(page, 'chat-stream-desktop');
  const box = await page.getByTestId('ai-message').last().boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: join(SHOTS, 'chat-stream-desktop-final.png') });

  const reqs = await app.evaluate(
    () => (globalThis as { __aniTest?: { ai?: { requests(): unknown[] } } }).__aniTest?.ai?.requests() ?? [],
  );
  expect(reqs).toHaveLength(2);
});

test('web: deltas reach the browser over /api/events while /api/run is still pending', async () => {
  test.setTimeout(120_000);
  l = await launchApp({ env: { ...mockEnv(), ANI_WEB_PORT: '0' } });
  const desk = l.page;
  await desk.getByTestId('nav-settings').click();
  await desk.getByTestId('settings-tab-remote').click();
  const toggle = desk.getByTestId('settings-web-toggle');
  await toggle.scrollIntoViewIfNeeded();
  await toggle.getByRole('switch').click();
  await expect(desk.getByTestId('web-local-url')).toHaveText(/^http:\/\/localhost:\d+$/, { timeout: 15_000 });
  const base = (await desk.getByTestId('web-local-url').textContent())!;

  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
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
  await desk.getByTestId('web-pair-new').click();
  const code = (await desk.getByTestId('web-pairing-code').textContent())!;
  await web.getByTestId('web-pair-code').fill(code);
  await web.getByTestId('web-pair-device').fill('E2E phone');
  await web.getByTestId('web-pair-submit').click();
  await expect(web.getByTestId('home')).toBeVisible({ timeout: 15_000 });

  // track the chat_send POST in the browser: it must still be open while the text streams in
  let openRuns = 0;
  const isChatSend = (r: { url(): string; postData(): string | null }) =>
    r.url().endsWith('/api/run') && (r.postData() ?? '').includes('"chat_send"');
  web.on('request', (r) => void (isChatSend(r) && openRuns++));
  web.on('requestfinished', (r) => void (isChatSend(r) && openRuns--));
  web.on('requestfailed', (r) => void (isChatSend(r) && openRuns--));

  await expectStreamedReply(web, 'chat-stream-web', () => openRuns > 0);
  await web.screenshot({ path: join(SHOTS, 'chat-stream-web-final.png') });
});
