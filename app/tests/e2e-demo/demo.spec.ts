import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * The GitHub Pages live demo (out/demo, base /founder-os/): the real core in the browser over SQLite wasm,
 * fictional data for "Alex", scripted AI. A fixed clock (Wed 16 Dec 2026, 10:10 in Berlin) keeps "today"
 * deterministic. Screenshots: app/.tmp/screenshots/demo-*.png.
 */
const SHOTS = join(resolve(__dirname, '../..'), '.tmp', 'screenshots');
const NOW = new Date('2026-12-16T09:10:00.000Z');

test.use({ timezoneId: 'Europe/Berlin', locale: 'en-GB' });

async function open(page: Page) {
  await page.clock.setFixedTime(NOW);
  await page.goto('./');
  await expect(page.getByTestId('demo-banner')).toBeVisible();
  await expect(page.getByTestId('page-title')).toHaveText(/Alex/, { timeout: 30_000 });
}

test.beforeAll(() => mkdirSync(SHOTS, { recursive: true }));

test('live demo: plan, timer, inbox, jobs, persistence and reset', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await open(page);
  // the rail is filled from the seeded demo data
  await expect(page.getByTestId('today-next-title')).not.toBeEmpty();
  await expect(page.getByTestId('nav-inbox-count')).toHaveAttribute('data-value', '1');
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(SHOTS, 'demo-home.png') });

  // "Plan my day" → scripted planner → real plan card → Apply
  await page.getByTestId('chat-suggestion').filter({ hasText: 'Plan my day' }).click();
  const plan = page.getByTestId('chat-plan-card');
  await expect(plan).toBeVisible();
  await page.getByTestId('chat-plan-apply').click();
  await expect(page.getByTestId('chat-plan-undo')).toBeVisible();
  await page.screenshot({ path: join(SHOTS, 'demo-plan.png') });

  // Timeline shows the applied blocks (template blocks + the fixed meeting)
  await page.getByTestId('nav-timeline').click();
  await expect.poll(() => page.locator('[data-testid="plan-block"]').count()).toBeGreaterThanOrEqual(5);
  await page.screenshot({ path: join(SHOTS, 'demo-timeline.png') });

  // Start the timer on the suggested next task
  await page.getByTestId('nav-home').click();
  await page.getByTestId('today-next-start').click();
  await expect(page.getByTestId('today-now-title')).not.toBeEmpty();
  await expect(page.getByTestId('timer-stop')).toBeVisible();

  // Inbox: capture text → scripted extraction → Accept
  await page.getByTestId('nav-inbox').click();
  await page.getByTestId('inbox-input').fill('Email the Initech recruiter about the onsite 20m');
  await page.getByTestId('inbox-submit').click();
  const accept = page.getByTestId('extraction-accept').first();
  await expect(accept).toBeVisible({ timeout: 20_000 });
  await accept.click();
  await page.screenshot({ path: join(SHOTS, 'demo-inbox.png') });

  // Jobs tab
  await page.getByTestId('nav-jobs').click();
  await expect(page.getByTestId('jobs-page')).toBeVisible();
  await expect(page.getByText('Globex').first()).toBeVisible();
  await page.screenshot({ path: join(SHOTS, 'demo-jobs.png') });

  // Free-form prompt → friendly demo-mode card
  await page.getByTestId('nav-home').click();
  await page
    .getByPlaceholder('Ask anything, or tell me what to change…')
    .fill('Write me a haiku about deadlines');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('chat-settings-card')).toContainText('Demo mode');

  // Persistence: a reload keeps the applied plan and the running timer
  await page.waitForTimeout(800); // snapshot debounce
  await page.reload();
  await expect(page.getByTestId('page-title')).toHaveText(/Alex/, { timeout: 30_000 });
  await expect(page.getByTestId('timer-stop')).toBeVisible();
  await page.getByTestId('nav-timeline').click();
  await expect.poll(() => page.locator('[data-testid="plan-block"]').count()).toBeGreaterThanOrEqual(5);

  // Reset demo → fresh data (no plan applied, nothing running)
  await page.getByTestId('demo-reset').click();
  await page.getByTestId('demo-reset-confirm').click();
  await expect(page.getByTestId('page-title')).toHaveText(/Alex/, { timeout: 30_000 });
  await expect(page.getByTestId('timer-stop')).toHaveCount(0);
  await expect(page.getByTestId('today-next-start')).toBeVisible();

  expect(errors).toEqual([]);
});

test('settings: demo info shown, desktop-only and secret sections hidden', async ({ page }) => {
  await open(page);
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('settings-demo-about')).toBeVisible();
  // tabs whose sections all need the desktop app are not offered at all
  for (const tab of ['ai', 'calendar', 'remote', 'data'])
    await expect(page.getByTestId(`settings-tab-${tab}`)).toHaveCount(0);
  await page.getByTestId('settings-tab-planning').click();
  await expect(page.locator('#settings-working-hours')).toBeVisible();
  await page.getByTestId('settings-tab-general').click();
  await expect(page.locator('#settings-hotkeys')).toHaveCount(0);
  await page.getByTestId('settings-tab-planning').click();
  await page.screenshot({ path: join(SHOTS, 'demo-settings.png') });
});
