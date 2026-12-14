import { skipOnboarding } from './launch';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

/**
 * Tracking E2E with the deterministic clock (ANI_TEST_HOOKS=1 + ANI_TEST_NOW, see electron/test-hooks.ts):
 * start a timer → tray title → a check-in becomes due (notification + Quick Check-in window) →
 * answer it in the mini window → the Today card disappears too (S2-24, S2-31, S2-14).
 */
const APP_DIR = resolve(__dirname, '../..');
const START = '2026-12-14T04:20:00.000Z'; // Mon 09:50 IST

let app: ElectronApplication;
let page: Page;
let dataDir: string;

test.beforeAll(async () => {
  const root = join(APP_DIR, '.tmp', 'e2e');
  mkdirSync(root, { recursive: true });
  dataDir = mkdtempSync(join(root, 'track-'));
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  delete env.ELECTRON_RUN_AS_NODE;
  Object.assign(env, { ANI_DATA_DIR: dataDir, ANI_TEST_HOOKS: '1', ANI_TEST_NOW: START });
  app = await electron.launch({ args: [APP_DIR], cwd: APP_DIR, env });
  page = await app.firstWindow();
  await skipOnboarding(page);
});

test.afterAll(async () => {
  await app?.close();
  rmSync(dataDir, { recursive: true, force: true });
});

/* eslint-disable @typescript-eslint/no-explicit-any */
const trayTitle = () => app.evaluate(() => (globalThis as any).__aniTest.trayTitle() as string);
const advance = (ms: number) => app.evaluate((_e, m) => (globalThis as any).__aniTest.clock.advance(m), ms);
const power = (ev: string) => app.evaluate((_e, x) => (globalThis as any).__aniTest.power.emit(x), ev);
const notes = () =>
  app.evaluate(() =>
    ((globalThis as any).__aniTest.notifications() as { title: string }[]).map((n) => n.title),
  );
const sql = (q: string, params: unknown[] = []) =>
  app.evaluate((_e, [qq, pp]) => (globalThis as any).__aniTest.db.all(qq, pp), [q, params] as const);
const miniWindow = () => app.windows().find((w) => w.url().includes('/mini/checkin')) ?? null;

test('timer, tray, check-in in the mini window, Today stays in sync', async () => {
  expect(await app.evaluate(() => (globalThis as any).__aniTest.clock.now())).toBe(START);
  const projectId = await page.evaluate(async () => {
    const res = await window.ani.run('list_projects', {});
    return res.ok ? (res.data as { id: string; name: string }[]).find((p) => p.name === 'Career')!.id : '';
  });
  await page.evaluate(
    (id) => window.ani.run('start_session', { projectId: id, label: 'Interview prep' }),
    projectId,
  );
  await expect(page.getByTestId('today-now-title')).toHaveText('Interview prep');
  await expect(page.getByTestId('today-now')).toHaveAttribute('data-state', 'running');
  await expect.poll(() => trayTitle()).toBe('▶ Interview prep 0:00');

  // 09:50 → 10:05: the 10:00 check-in becomes due
  await advance(15 * 60_000);
  await expect.poll(() => trayTitle()).toBe('▶ Interview prep 0:15');
  await expect.poll(notes).toContain('Check-in 10:00');
  await expect(page.getByTestId('today-checkin')).toHaveAttribute('data-state', 'pending');
  await expect(page.getByTestId('checkin-recorded-min')).toHaveAttribute('data-value', '10');

  await expect.poll(() => !!miniWindow()).toBe(true);
  const mini = miniWindow()!;
  const checkinId = await page.getByTestId('today-checkin').getAttribute('data-checkin-id');
  await expect(mini.getByTestId('quick-checkin')).toHaveAttribute('data-checkin-id', checkinId!);
  await expect(mini.getByTestId('quick-checkin-period')).toHaveAttribute(
    'data-start',
    '2026-12-14T03:30:00.000Z',
  );
  await mini.getByTestId('checkin-confirm').click();

  await expect(page.getByTestId('today-checkin')).toHaveCount(0);
  const rows = await sql('SELECT status, response_kind FROM checkins WHERE id = ?', [checkinId]);
  expect(rows).toEqual([{ status: 'answered', response_kind: 'on_plan' }]);

  // Space pauses on Today
  await page.locator('body').click();
  await page.keyboard.press('Space');
  await expect(page.getByTestId('today-now')).toHaveAttribute('data-state', 'paused');
  await expect.poll(() => trayTitle()).toBe('⏸ Interview prep 0:15');
});

test('sleep with the timer running → one catch-up check-in in the mini window (S2-26)', async () => {
  await page.keyboard.press('Space'); // resume
  await expect(page.getByTestId('today-now')).toHaveAttribute('data-state', 'running');
  await power('suspend');
  await advance(2 * 3600_000);
  await power('resume');
  await expect(page.getByTestId('today-now')).toHaveAttribute('data-state', 'stopped');
  const pending = await sql(
    "SELECT catch_up, due_at FROM checkins WHERE status = 'pending' AND deleted_at IS NULL",
  );
  expect(pending).toEqual([{ catch_up: 1, due_at: '2026-12-14T06:35:00.000Z' }]);
  await expect.poll(() => !!miniWindow()).toBe(true);
  await expect(miniWindow()!.getByTestId('quick-checkin')).toHaveAttribute('data-catch-up', 'true');
  await expect.poll(() => trayTitle()).toBe('');
});
