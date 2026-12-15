import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchApp, type Launched } from './launch';

const ANIOS = join(__dirname, '..', 'fixtures', 'golden-week.anios.json');
let l: Launched;
test.afterEach(async () => {
  await l?.close();
});

test('first run wizard → Home; never shown again', async () => {
  l = await launchApp({ onboarding: true });
  const { page } = l;
  await expect(page.getByTestId('onboarding')).toHaveAttribute('data-step', 'key');
  await page.getByTestId('onboarding-skip').click();
  await expect(page.getByTestId('onboarding-hours-start')).toHaveValue('09:00');
  await expect(page.getByTestId('onboarding-hours-end')).toHaveValue('20:00');
  await page.getByTestId('onboarding-next').click();
  await expect(page.getByTestId('onboarding-project-row')).toHaveCount(5);
  await page.getByTestId('onboarding-next').click();
  await page.getByTestId('onboarding-seed-preview').click();
  await expect(page.getByTestId('onboarding-seed-summary')).toContainText(
    'Will create 14 tasks, 7 goals, 31 blocks',
  );
  await page.getByTestId('onboarding-skip').click();
  await page.getByTestId('onboarding-done').click();
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(page.getByTestId('today-stat-line')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('home')).toBeVisible();
});

test('import preview → apply → already imported; review and MCP settings', async () => {
  l = await launchApp();
  const { page } = l;
  await page.getByTestId('nav-settings').click();
  await page.getByTestId('settings-tab-data').click();
  await page.getByTestId('settings-import-file').setInputFiles(ANIOS);
  const summary = page.getByTestId('import-preview-summary');
  await expect(summary).toHaveAttribute('data-tasks', '29');
  await expect(summary).toHaveAttribute('data-goals', '6');
  await expect(summary).toHaveAttribute('data-blocks', '35');
  await page.getByTestId('import-cancel').click();
  // Applying needs the other domains' create_* commands; on this branch only create_project exists.
  const small = join(l.dataDir, 'small.anios.json');
  writeFileSync(
    small,
    JSON.stringify({
      schema_version: '1.0',
      import_id: 'e2e-small-1',
      timezone: 'Asia/Kolkata',
      operations: [{ op: 'create_project', data: { name: 'E2E Imported', area: 'business' } }],
    }),
  );
  await page.getByTestId('settings-import-file').setInputFiles(small);
  await page.getByTestId('import-apply').click();
  await expect(page.getByTestId('toast-undo')).toBeVisible();
  await page.getByTestId('settings-tab-planning').click();
  await expect(page.getByTestId('settings-projects').locator('li')).toHaveCount(6);
  await page.getByTestId('settings-tab-data').click();
  await page.getByTestId('settings-import-file').setInputFiles(small);
  await expect(page.getByTestId('import-notice')).toHaveAttribute('data-kind', 'already-imported');
  await expect(page.getByTestId('import-apply')).toBeHidden();
  await page.getByTestId('import-cancel').click();
  // the undo toast may have timed out while switching tabs: ⌘Z undoes the import the same way
  await page.locator('body').click();
  await page.keyboard.press('Meta+z');
  await page.getByTestId('settings-tab-planning').click();
  await expect(page.getByTestId('settings-projects').locator('li')).toHaveCount(5);

  // MCP off by default, can be switched on
  await page.getByTestId('settings-tab-remote').click();
  await expect(page.getByTestId('settings-mcp-toggle')).toHaveAttribute('data-state', 'off');
  await page.getByTestId('settings-mcp-toggle').click();
  await expect(page.getByTestId('settings-mcp-toggle')).toHaveAttribute('data-state', 'on');
  const status = await page.evaluate(() => window.ani.run('get_mcp_status', {}));
  expect(status.ok && (status.data as { address: string | null }).address).toBe('127.0.0.1');
  await page.getByTestId('settings-mcp-toggle').click();
  await expect(page.getByTestId('settings-mcp-toggle')).toHaveAttribute('data-state', 'off');

  // backups
  await page.getByTestId('settings-tab-data').click();
  await page.getByTestId('settings-backup-now').click();
  await expect(page.getByTestId('settings-backup-row')).toHaveCount(1);

  // Timeline → Review (week of the imported plan)
  await page.getByTestId('nav-timeline').click();
  await page.getByTestId('timeline-review').click();
  await expect(page.getByTestId('review')).toHaveAttribute('data-period', 'week');
  await page.evaluate(() => (location.hash = '#/timeline/review?period=week&start=2026-12-07'));
  await expect(page.getByTestId('review')).toHaveAttribute('data-start', '2026-12-07');
  await expect(page.getByTestId('review-metric-planned-work-min')).toHaveAttribute('data-value', /\d+/);
  for (const c of ['planned-vs-recorded', 'allocation', 'goals', 'coverage'])
    await expect(page.getByTestId(`review-chart-${c}`)).toBeVisible();
  await expect(page.getByTestId('review')).not.toContainText(/productiv/i);
});
