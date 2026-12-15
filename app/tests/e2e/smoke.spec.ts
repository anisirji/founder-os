import { expect, test } from '@playwright/test';
import { launchApp, type Launched } from './launch';

let l: Launched;
test.beforeAll(async () => {
  l = await launchApp({ executablePath: process.env.ANI_E2E_EXECUTABLE || undefined });
});
test.afterAll(async () => {
  await l?.close();
});

test('launches on Home and navigates between pages', async () => {
  const { page } = l;
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(page.getByTestId('page-title')).toHaveText(/^Good (morning|afternoon|evening)(, \w+)?\.$/);
  for (const [nav, title] of [
    ['nav-inbox', 'Inbox'],
    ['nav-timeline', 'Timeline'],
    ['nav-goals', 'Goals'],
    ['nav-settings', 'Settings'],
  ] as const) {
    await page.getByTestId(nav).click();
    await expect(page.getByTestId('page-title')).toHaveText(title);
  }
  await page.getByTestId('nav-home').click();
  await expect(page.getByTestId('home')).toBeVisible();
  // /today stays as an alias of Home
  await page.evaluate(() => (window.location.hash = '#/today'));
  await expect(page.getByTestId('home')).toBeVisible();
});

test('renderer is sandboxed and only sees window.ani', async () => {
  const shape = await l.page.evaluate(() => ({
    keys: Object.keys(window.ani).sort(),
    hasRequire: typeof (window as unknown as { require?: unknown }).require,
    hasProcess: typeof (window as unknown as { process?: unknown }).process,
  }));
  expect(shape).toEqual({ keys: ['on', 'run'], hasRequire: 'undefined', hasProcess: 'undefined' });
});

test('settings lists seeded projects; commands over IPC invalidate queries; ⌘Z undoes', async () => {
  const { page } = l;
  await page.getByTestId('nav-settings').click();
  await page.getByTestId('settings-tab-planning').click();
  const items = page.getByTestId('settings-projects').locator('li');
  await expect(items).toHaveCount(5);

  const res = await page.evaluate(() =>
    window.ani.run('create_project', { name: 'E2E Project', color: '#112233' }),
  );
  expect(res.ok).toBe(true);
  await expect(items).toHaveCount(6);

  await page.locator('body').click();
  await page.keyboard.press('Meta+z');
  await expect(page.getByRole('status')).toContainText('Undone');
  await expect(items).toHaveCount(5);
});

test('⌘K opens the palette and ⌘J toggles the AI panel', async () => {
  const { page } = l;
  await page.keyboard.press('Meta+k');
  const input = page.getByPlaceholder('Type a command…');
  await expect(input).toBeVisible();
  await input.fill('Go to Goals');
  await expect(page.locator('[cmdk-item][data-selected="true"]')).toContainText('Go to Goals');
  await input.press('Enter');
  await expect(page.getByTestId('page-title')).toHaveText('Goals');
  await page.keyboard.press('Meta+j');
  await expect(page.getByTestId('ai-panel')).toBeVisible();
  await page.keyboard.press('Meta+j');
  await expect(page.getByTestId('ai-panel')).toHaveCount(0);
});

test('quick check-in mini window opens at 360×220, always on top', async () => {
  const { app, page } = l;
  const [mini] = await Promise.all([
    app.waitForEvent('window'),
    page.evaluate(() => window.ani.run('open_quick_checkin', {})),
  ]);
  await mini.waitForSelector('[data-testid="quick-checkin"]');
  const info = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .filter((w) => w.webContents.getURL().includes('/mini/checkin'))
      .map((w) => ({ size: w.getSize(), onTop: w.isAlwaysOnTop() })),
  );
  expect(info).toEqual([{ size: [360, 220], onTop: true }]);
  await page.evaluate(() => window.ani.run('close_quick_checkin', {}));
});

test('binary inputs (Uint8Array / ArrayBuffer) survive the single IPC API', async () => {
  const res = await l.page.evaluate(async () => [
    await window.ani.run('ping', { data: new Uint8Array([1, 2, 3, 4]) }),
    await window.ani.run('ping', { data: new ArrayBuffer(16) }),
  ]);
  expect(res.map((r) => (r.ok ? (r.data as { byteLength: number }).byteLength : r.error.code))).toEqual([
    4, 16,
  ]);
});

test('closing the main window keeps the app alive in the tray', async () => {
  const { app } = l;
  const mainWindows = () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .filter((w) => !w.isDestroyed() && !w.webContents.getURL().includes('/mini/'))
        .map((w) => ({ id: w.id, visible: w.isVisible() })),
    );
  const [main] = await mainWindows();
  expect(main).toMatchObject({ visible: true });
  await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.close(), main!.id);
  await expect.poll(mainWindows).toEqual([{ id: main!.id, visible: false }]);
  // the app process is still alive and serving commands
  expect(await app.evaluate(({ app: a }) => a.isReady())).toBe(true);
});
