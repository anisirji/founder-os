import { expect, test, type Page } from '@playwright/test';
import { launchApp, type Launched } from './launch';

/**
 * Timeline (plan domain): fill from template → ghost preview → apply → undo, locks, original-plan overlay,
 * details drawer, AI-style proposals arriving as `plan:proposal`, and the three views.
 */
let l: Launched;
test.beforeAll(async () => {
  l = await launchApp({ executablePath: process.env.ANI_E2E_EXECUTABLE || undefined });
});
test.afterAll(async () => {
  await l?.close();
});

type Res<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };
const run = async <T = unknown>(page: Page, name: string, input: unknown): Promise<T> => {
  const res = (await page.evaluate(([n, i]) => window.ani.run(n as string, i), [name, input])) as Res<T>;
  if (!res.ok) throw new Error(`${name}: ${res.error.code} ${res.error.message}`);
  return res.data;
};
const runRaw = (page: Page, name: string, input: unknown) =>
  page.evaluate(([n, i]) => window.ani.run(n as string, i), [name, input]) as Promise<Res<unknown>>;

/** Tomorrow's local date in Asia/Kolkata (the default work.timezone), always in the future. */
const tomorrowIst = () => {
  const ist = new Date(Date.now() + 330 * 60_000 + 86_400_000);
  return ist.toISOString().slice(0, 10);
};
/** Local IST wall time on a date → UTC ISO. */
const ist = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + (h! * 60 + m! - 330) * 60_000).toISOString();
};
const planCount = async (page: Page, date: string) =>
  (await run<{ blocks: unknown[] }>(page, 'get_day_plan', { date })).blocks.length;

async function gotoDay(page: Page, date: string) {
  await page.getByTestId('nav-timeline').click();
  await expect(page.getByTestId('page-title')).toHaveText('Timeline');
  await page.getByTestId('timeline-view-day').click();
  await expect(page.locator('[data-testid="timeline-day"]')).toHaveCount(1);
  // the page opens on today (or the last viewed date); step until the anchor date's lane is shown
  const lane = page.locator(`[data-testid="timeline-day"][data-date="${date}"]`);
  for (let i = 0; i < 3 && !(await lane.isVisible()); i++) {
    const before = await page.locator('[data-testid="timeline-day"]').getAttribute('data-date');
    await page.getByTestId('timeline-next').click();
    await expect(page.locator('[data-testid="timeline-day"]')).not.toHaveAttribute('data-date', before ?? '');
  }
  await expect(lane).toBeVisible();
}

test('fill my day: preview as ghost blocks, nothing written until Apply, then ⌘Z undoes', async () => {
  const { page } = l;
  const day = tomorrowIst();
  await run(page, 'set_day_template', {
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    name: 'Workday',
    blocks: [
      { start: '09:00', end: '11:00', title: 'Job hunt' },
      { start: '11:00', end: '12:00', title: 'Interview prep' },
      { start: '13:00', end: '14:00', title: 'Break', kind: 'break' },
      { start: '14:00', end: '16:00', title: 'Delivery (focus project of the day)', focusProjectSlot: true },
    ],
  });
  await gotoDay(page, day);
  await page.getByTestId('timeline-fill-day').click();
  await expect(page.getByTestId('proposal-diff')).toBeVisible();
  await expect(page.getByTestId('proposal-count')).toHaveAttribute('data-value', '4');
  await expect(page.getByTestId('ghost-block')).toHaveCount(4);
  await expect(page.locator('[data-testid="ghost-block"][data-op="create"]')).toHaveCount(4);
  await expect(page.getByTestId('proposal-career-share')).toBeVisible();
  expect(await planCount(page, day)).toBe(0); // propose is read-only

  await page.getByTestId('proposal-apply').click();
  await expect(page.getByTestId('proposal-diff')).toHaveCount(0);
  await expect(page.getByTestId('plan-block')).toHaveCount(4);
  expect(await planCount(page, day)).toBe(4);

  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Meta+z');
  await expect(page.getByTestId('plan-block')).toHaveCount(0);
  expect(await planCount(page, day)).toBe(0);
});

test('discarding a proposal changes nothing', async () => {
  const { page } = l;
  const day = tomorrowIst();
  await gotoDay(page, day);
  await page.getByTestId('timeline-fill-day').click();
  await expect(page.getByTestId('ghost-block')).not.toHaveCount(0);
  await page.getByTestId('proposal-discard').click();
  await expect(page.getByTestId('ghost-block')).toHaveCount(0);
  expect(await planCount(page, day)).toBe(0);
});

test('locked blocks, original-plan overlay, details drawer, AI proposals and views', async () => {
  const { page } = l;
  const day = tomorrowIst();
  const a = await run<{ id: string }>(page, 'create_block', {
    title: 'Deep work',
    startAt: ist(day, '09:00'),
    endAt: ist(day, '10:00'),
  });
  const meeting = await run<{ id: string }>(page, 'create_block', {
    title: 'Interview',
    kind: 'meeting',
    protected: true,
    startAt: ist(day, '11:00'),
    endAt: ist(day, '12:00'),
  });
  await gotoDay(page, day);
  await expect(page.locator(`[data-testid="plan-block"][data-id="${meeting.id}"]`)).toHaveAttribute(
    'data-locked',
    'true',
  );
  await expect(page.locator(`[data-testid="plan-block"][data-id="${a.id}"]`)).toHaveAttribute(
    'data-locked',
    'false',
  );

  // move as the user → original kept; the overlay shows it
  const moved = await run<{ id: string }>(page, 'move_block', {
    id: a.id,
    startAt: ist(day, '15:00'),
    endAt: ist(day, '16:00'),
  });
  await expect(page.locator(`[data-testid="plan-block"][data-id="${moved.id}"]`)).toBeVisible();
  await expect(page.locator('[data-superseded="true"]')).toHaveCount(0);
  await page.getByTestId('timeline-show-original').click();
  await expect(
    page.locator(`[data-testid="plan-block"][data-superseded="true"][data-id="${a.id}"]`),
  ).toBeVisible();
  await page.getByTestId('timeline-show-original').click();

  // AI may not move the protected meeting; a user move needs confirmation
  // (runs as the renderer's actor `user`, so expect confirmation_required)
  const userMove = await runRaw(page, 'move_block', {
    id: meeting.id,
    startAt: ist(day, '17:00'),
    endAt: ist(day, '18:00'),
  });
  expect(userMove.ok || userMove.error.code).toBe('confirmation_required');

  // details drawer with change log
  await page.locator(`[data-testid="plan-block"][data-id="${moved.id}"]`).click();
  await expect(page.getByTestId('segment-detail')).toBeVisible();
  await expect(page.getByTestId('segment-detail-versions')).toContainText('Original');
  await expect(page.getByTestId('segment-detail-changelog')).toContainText('move block');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('segment-detail')).toHaveCount(0);

  // A proposal from anywhere (AI panel, MCP, palette) appears as ghosts with problems listed
  await run(page, 'propose_schedule', {
    upserts: [
      { id: moved.id, startAt: ist(day, '13:00'), endAt: ist(day, '14:00') },
      { title: 'Prep', startAt: ist(day, '10:00'), endAt: ist(day, '11:00') },
    ],
    deletes: [],
  });
  await expect(page.getByTestId('proposal-diff')).toBeVisible();
  await expect(page.locator('[data-testid="ghost-block"][data-op="move"]')).toHaveCount(1);
  await expect(page.locator('[data-testid="ghost-block"][data-op="create"]')).toHaveCount(1);
  await page.getByTestId('proposal-discard').click();

  // all three views render
  await page.getByTestId('timeline-view-week').click();
  await expect(page.locator('[data-testid="timeline-day"]')).toHaveCount(7);
  await page.getByTestId('timeline-view-month').click();
  await expect(page.locator('.ani-month-summary').first()).toBeVisible();
  await page.getByTestId('timeline-view-day').click();
  await expect(page.locator('[data-testid="timeline-day"]')).toHaveCount(1);
});
