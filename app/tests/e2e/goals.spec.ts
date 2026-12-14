import { expect, test } from '@playwright/test';
import { launchApp, type Launched } from './launch';

let l: Launched;
test.beforeAll(async () => {
  l = await launchApp({ executablePath: process.env.ANI_E2E_EXECUTABLE || undefined });
});
test.afterAll(async () => {
  await l?.close();
});

type RunResult = { ok: true; data: Record<string, unknown> } | { ok: false; error: { code: string } };
const run = (name: string, input: unknown) =>
  l.page.evaluate(([n, i]) => window.ani.run(n as never, i as never), [
    name,
    input,
  ] as const) as Promise<RunResult>;
const data = async (name: string, input: unknown) => {
  const r = await run(name, input);
  if (!r.ok) throw new Error(`${name} failed: ${r.error.code}`);
  return r.data;
};

test('⌘N quick add parses locally and shows the decision hint (S2-02, DECISIONS §16)', async () => {
  const { page } = l;
  await page.getByTestId('nav-home').click();
  await page.locator('body').click();
  await page.keyboard.press('Meta+n');
  const dialog = page.getByTestId('quick-add-task');
  await expect(dialog).toBeVisible();
  await page.getByTestId('quick-add-input').fill('Fix Learning driver login 45m Learning');
  await expect(page.getByTestId('quick-add-hint')).toHaveAttribute('data-decision', 'schedule');
  await page.getByTestId('quick-add-input').press('Enter');
  await expect(dialog).toHaveCount(0);
  const tasks = (await data('list_tasks', { search: 'driver login' })) as unknown as {
    estimateMin: number;
    projectId: string;
    status: string;
  }[];
  const projects = (await data('list_projects', {})) as unknown as { id: string; name: string }[];
  expect(tasks).toHaveLength(1);
  expect(tasks[0]).toMatchObject({
    estimateMin: 45,
    status: 'todo',
    projectId: projects.find((p) => p.name === 'Learning')!.id,
  });
});

test('goals page: create a goal, see its card, log progress, ⌘Z undoes', async () => {
  const { page } = l;
  await page.getByTestId('nav-goals').click();
  await expect(page.getByTestId('page-title')).toHaveText('Goals');
  await page.getByTestId('goal-new').click();
  await page.getByTestId('goal-form-title').fill('Job applications');
  await page.getByTestId('goal-form-kind-numeric').click();
  await page.getByTestId('goal-form-target').fill('200');
  await page.getByTestId('goal-form-unit').fill('applications');
  await page.getByTestId('goal-form-commit').fill('10');
  await page.getByTestId('goal-form-submit').click();
  const card = page.getByTestId('goal-card').filter({ hasText: 'Job applications' });
  await expect(card).toHaveAttribute('data-kind', 'numeric');
  await expect(card.getByTestId('goal-effort')).toHaveAttribute('data-commit', '600');
  await expect(card.getByTestId('goal-result-bar')).toHaveAttribute('data-value', '0');

  await card.getByTestId('goal-log-progress').click();
  await page.getByTestId('log-progress-amount').fill('5');
  await page.getByTestId('log-progress-submit').click();
  await expect(card.getByTestId('goal-result-bar')).toHaveAttribute('data-value', '0.025');

  await page.locator('body').click();
  await page.keyboard.press('Meta+z');
  await expect(card.getByTestId('goal-result-bar')).toHaveAttribute('data-value', '0');
});

test('binary goal shows indicators; detail view shows the progress log', async () => {
  const { page } = l;
  const goal = await data('create_goal', {
    title: 'Secure a new job',
    indicators: [{ name: 'Applications', weeklyTarget: 50 }],
  });
  const card = page.locator(`[data-testid="goal-card"][data-id="${String(goal.id)}"]`);
  await expect(card.getByTestId('goal-indicator')).toHaveAttribute('data-target', '50');
  await card.getByRole('button', { name: 'Secure a new job', exact: true }).click();
  await expect(page.getByTestId('goal-detail')).toBeVisible();
  await page.getByTestId('goal-log-progress').click();
  await page.getByTestId('log-progress-amount').fill('3');
  await page.getByTestId('log-progress-note').fill('LinkedIn batch');
  await page.getByTestId('log-progress-submit').click();
  await expect(page.getByTestId('goal-detail')).toContainText('Applications · LinkedIn batch');
  await page.getByRole('button', { name: 'Goals', exact: true }).first().click();
  await expect(card.getByTestId('goal-indicator')).toHaveAttribute('data-actual', '3');
});

test('focus panel warns above 3 active projects and moves projects between columns', async () => {
  const { page } = l;
  await page.getByTestId('goals-view-goals').click();
  await expect(page.getByTestId('focus-panel')).toHaveAttribute('data-active-count', '5');
  await expect(page.getByTestId('focus-warning')).toBeVisible();
  const pd = page.getByTestId('focus-project').filter({ hasText: 'Personal' });
  await pd.getByTestId('focus-status-select').selectOption('queued');
  const cm = page.getByTestId('focus-project').filter({ hasText: 'Client work' });
  await cm.getByTestId('focus-status-select').selectOption('frozen');
  await expect(page.getByTestId('focus-panel')).toHaveAttribute('data-active-count', '3');
  await expect(page.getByTestId('focus-warning')).toHaveCount(0);
  await expect(page.getByTestId('focus-column-queued')).toContainText('Personal');
});

test('job applications (now in Jobs, linked from Goals) feed the goal; interview stage and follow-up task', async () => {
  const { page } = l;
  await data('create_goal', {
    title: 'Interviews attended',
    kind: 'numeric',
    targetValue: 20,
    unit: 'interviews',
  });
  await page.getByTestId('nav-goals').click();
  await page.getByTestId('goals-jobs-link').click();
  await expect(page.getByTestId('jobs-applications')).toBeVisible();
  await page.getByTestId('job-new').click();
  await page.getByTestId('job-form-company').fill('Acme');
  await page.getByTestId('job-form-role').fill('Backend engineer');
  await page.getByTestId('job-form-stage').selectOption('applied');
  await page.getByTestId('job-form-follow-up').fill('2027-01-05');
  await page.getByTestId('job-form-submit').click();
  await expect(page.getByTestId('job-detail-title')).toContainText('Acme');
  await page.getByTestId('job-detail-back').click();
  const row = page.getByTestId('job-row').filter({ hasText: 'Acme' });
  await expect(row).toHaveAttribute('data-state', 'applied');

  const goals = (await data('list_goals', {})) as unknown as {
    title: string;
    currentValue: number;
    indicators: { name: string; thisWeek: number }[];
  }[];
  expect(goals.find((g) => g.title === 'Job applications')?.currentValue).toBe(1);
  expect(goals.find((g) => g.title === 'Secure a new job')?.indicators[0]?.thisWeek).toBe(4);

  await row.getByTestId('job-stage-select').selectOption('interview');
  await expect(row).toHaveAttribute('data-state', 'interview');
  await expect
    .poll(async () => {
      const gs = (await data('list_goals', {})) as unknown as { title: string; currentValue: number }[];
      return gs.find((g) => g.title === 'Interviews attended')?.currentValue;
    })
    .toBe(1);

  const followUps = (await data('list_tasks', { search: 'Follow up: Acme' })) as unknown as {
    dueAt: string;
  }[];
  expect(followUps).toHaveLength(1);
  expect(followUps[0]!.dueAt.startsWith('2027-01-05')).toBe(true);
});

test('lead tracker: enrolled lead logs an enrolment', async () => {
  const { page } = l;
  await data('create_goal', {
    title: 'Enrol 60 Side project students',
    kind: 'numeric',
    targetValue: 60,
    unit: 'students',
  });
  await page.getByTestId('nav-goals').click();
  await page.getByTestId('goals-view-leads').click();
  await page.getByTestId('lead-new').click();
  await page.getByTestId('lead-form-name').fill('Riverside College');
  await page.getByTestId('lead-form-submit').click();
  const row = page.getByTestId('lead-row').filter({ hasText: 'Riverside College' });
  await row.getByTestId('lead-status-select').selectOption('enrolled');
  await expect
    .poll(async () => {
      const gs = (await data('list_goals', {})) as unknown as { title: string; currentValue: number }[];
      return gs.find((g) => g.title.startsWith('Enrol 60'))?.currentValue;
    })
    .toBe(1);
});

test('Not now list: park from quick add, then bring it back', async () => {
  const { page } = l;
  await page.getByTestId('goals-view-parked').click();
  await page.locator('body').click();
  await page.keyboard.press('Meta+n');
  await page.getByTestId('quick-add-input').fill('TV remote controller idea');
  await expect(page.getByTestId('quick-add-hint')).toHaveAttribute('data-decision', 'park');
  await page.getByTestId('quick-add-input').press('Enter');
  const row = page.getByTestId('parked-list').getByTestId('task-row').filter({ hasText: 'TV remote' });
  await expect(row).toHaveAttribute('data-state', 'parked');
  await row.getByTestId('parked-activate').click();
  await expect(row).toHaveCount(0);
});

test('⌘K: "add task …" is parsed locally and creates the task', async () => {
  const { page } = l;
  await page.keyboard.press('Meta+k');
  const input = page.getByPlaceholder('Type a command…');
  await input.fill('add task Draft workshop flyer 30m Side project');
  await expect(page.locator('[cmdk-item][data-selected="true"]')).toContainText(
    'Add task: Draft workshop flyer',
  );
  await input.press('Enter');
  await expect
    .poll(
      async () => ((await data('list_tasks', { search: 'workshop flyer' })) as unknown as unknown[]).length,
    )
    .toBe(1);
});
