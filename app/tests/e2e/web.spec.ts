import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { launchApp, type Launched } from './launch';

/**
 * Web version (DECISIONS §34–35) end to end, with nothing exposed publicly: the app serves the web UI on a random
 * localhost port (ANI_WEB_PORT=0), a Playwright Chromium page with a CDP virtual authenticator pairs with a code
 * from the desktop window, registers a passkey, uses Home, and the desktop window updates live.
 */
const SHOTS = join(resolve(__dirname, '../..'), '.tmp', 'screenshots');

let l: Launched | undefined;
let browser: Browser | undefined;
test.afterEach(async () => {
  await browser?.close();
  await l?.close();
  browser = undefined;
  l = undefined;
});

async function sendChat(page: Page, text: string) {
  const input = page.getByTestId('ai-input');
  await input.fill(text);
  await input.press('Enter');
}

test('web: pair with a desktop code, passkey sign-in, live updates both ways, undo, logout', async () => {
  test.setTimeout(120_000);
  mkdirSync(SHOTS, { recursive: true });
  l = await launchApp({ env: { ANI_WEB_PORT: '0' } });
  const desk = l.page;
  await desk.setViewportSize({ width: 1280, height: 860 });

  // Desktop: Settings → Web access → turn the web version on.
  await desk.getByTestId('nav-settings').click();
  await desk.getByTestId('settings-tab-remote').click();
  const toggle = desk.getByTestId('settings-web-toggle');
  await toggle.scrollIntoViewIfNeeded();
  await expect(toggle).toHaveAttribute('data-state', 'off');
  await toggle.getByRole('switch').click();
  await expect(toggle).toHaveAttribute('data-state', 'on');
  await expect(desk.getByTestId('web-local-url')).toHaveText(/^http:\/\/localhost:\d+$/, { timeout: 15_000 });
  const base = (await desk.getByTestId('web-local-url').textContent())!;

  // Browser with a virtual platform authenticator (Touch ID stand-in).
  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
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
  const consoleErrors: string[] = [];
  web.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });

  // Signed out → /login, which offers pairing (no passkey yet).
  await web.goto(base);
  await expect(web).toHaveURL(`${base}/login`);
  await expect(web.getByTestId('web-login')).toBeVisible();
  await expect(web.getByTestId('web-pair-code')).toBeVisible();
  // A wrong code is refused.
  await web.getByTestId('web-pair-code').fill('AAAA-AAAA');
  await web.getByTestId('web-pair-submit').click();
  await expect(web.getByTestId('web-login-error')).toContainText(/No pairing code is active/);
  await web.screenshot({ path: join(SHOTS, 'web-login.png') });

  // Desktop: "Pair a new device" shows the one-time code; the browser types it and creates its passkey.
  await desk.getByTestId('web-pair-new').click();
  const code = (await desk.getByTestId('web-pairing-code').textContent())!;
  expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  await desk.getByTestId('settings-web-pairing').screenshot({ path: join(SHOTS, 'web-desktop-pairing.png') });
  await web.getByTestId('web-pair-code').fill(code);
  await web.getByTestId('web-pair-device').fill('E2E Chromium');
  await web.getByTestId('web-pair-submit').click();
  await expect(web).toHaveURL(`${base}/`, { timeout: 15_000 });
  await expect(web.getByTestId('home')).toBeVisible();
  await expect(web.getByTestId('page-title')).toHaveText(/^Good (morning|afternoon|evening)(, \w+)?\.$/);
  const cookies = await ctx.cookies();
  expect(cookies.find((c) => c.name === '__Host-fos_session')).toMatchObject({
    httpOnly: true,
    secure: true,
    sameSite: 'Strict',
  });

  // Desktop Settings lists the new passkey and the signed-in browser (live, via web:changed).
  await expect(desk.getByTestId('web-passkey-row')).toContainText('E2E Chromium');
  await expect(desk.getByTestId('web-session-row')).toHaveCount(1);

  // Desktop goes Home; the web chat adds a task; the desktop rail shows it live.
  await desk.getByTestId('nav-home').click();
  await expect(desk.getByTestId('home')).toBeVisible();
  await sendChat(web, 'add task fix login 90m Learning');
  const answer = web.locator('[data-testid="ai-message"][data-role="assistant"]').last();
  await expect(answer.getByTestId('chat-card-row')).toContainText('fix login');
  await expect(desk.getByTestId('today-next-title')).toHaveText('fix login', { timeout: 10_000 });
  const deskTasks = () =>
    desk.evaluate(async () => {
      const r = await window.ani.run('list_tasks', { status: 'open' });
      return r.ok ? (r.data as { title: string }[]).map((t) => t.title) : null;
    });
  expect(await deskTasks()).toEqual(['fix login']);

  // …and the other way: a task made on the desktop shows up in the browser without reloading.
  await desk.evaluate(() => window.ani.run('create_task', { title: 'call the bank', estimateMin: 15 }));
  await expect
    .poll(() =>
      web.evaluate(async () => {
        const r = await window.ani.run('list_tasks', { status: 'open' });
        return r.ok ? (r.data as { title: string }[]).map((t) => t.title).sort() : null;
      }),
    )
    .toEqual(['call the bank', 'fix login']);
  await desk.evaluate(() => window.ani.run('undo', {}));
  await expect.poll(deskTasks).toEqual(['fix login']);

  await web.screenshot({ path: join(SHOTS, 'web-home-desktop.png') });

  // ⌘Z in the browser (outside the composer) undoes the web-made task; the desktop sees it go.
  await web.getByTestId('home-summary').click();
  await web.keyboard.press('Meta+z');
  await expect.poll(deskTasks).toEqual([]);
  await expect(desk.getByTestId('today-next-title').filter({ hasText: 'fix login' })).toHaveCount(0);

  // Desktop-only commands never act on the Mac from the web; the browser answers them itself.
  const blocked = await web.evaluate(async () => {
    const r = await fetch('/api/run', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-founder-os': '1' },
      body: JSON.stringify({ name: 'open_quick_checkin', input: {} }),
    });
    return r.json();
  });
  expect(blocked).toMatchObject({ ok: false, error: { code: 'forbidden' } });
  await web.evaluate(() => window.ani.run('open_quick_checkin', {}));
  await expect(web.getByTestId('web-checkin')).toBeVisible();
  await web.getByTestId('web-checkin').getByRole('button', { name: 'Close' }).click();
  await expect(web.getByTestId('web-checkin')).toHaveCount(0);

  // Phone width: bottom nav, Today rail as a drawer.
  await web.setViewportSize({ width: 390, height: 844 });
  await expect(web.getByTestId('bottom-nav')).toBeVisible();
  await expect(web.getByTestId('home-rail')).toBeHidden();
  await web.screenshot({ path: join(SHOTS, 'web-home-phone.png') });
  await web.getByTestId('home-rail-open').click();
  await expect(web.getByTestId('home-rail')).toBeVisible();
  await web.screenshot({ path: join(SHOTS, 'web-home-phone-today.png') });
  await web.getByTestId('home-rail-close').click();
  await web.getByTestId('bottom-nav-inbox').click();
  await expect(web.getByTestId('page-title')).toHaveText('Inbox');
  await web.screenshot({ path: join(SHOTS, 'web-inbox-phone.png') });

  // Settings in the browser: no Mac-only sections; this browser is marked; sign out.
  await web.goto(`${base}/#/settings?tab=remote`);
  await expect(web.getByTestId('settings-section-web-access')).toBeVisible();
  await expect(web.locator('#settings-hotkeys')).toHaveCount(0);
  await expect(web.locator('#settings-startup')).toHaveCount(0);
  await expect(web.getByTestId('web-session-row')).toContainText('This browser');
  await web
    .getByTestId('settings-section-web-access')
    .screenshot({ path: join(SHOTS, 'web-settings-phone.png') });
  await web.setViewportSize({ width: 1280, height: 820 });
  await web.getByTestId('web-logout').click();
  await expect(web).toHaveURL(`${base}/login`);
  const after = await web.evaluate(async () => (await fetch('/api/run', { method: 'POST' })).status);
  expect(after).toBe(401);
  await expect(desk.getByTestId('home')).toBeVisible();

  // Sign in again with the passkey (no code needed).
  await expect(web.getByTestId('web-login-passkey')).toBeVisible();
  await web.getByTestId('web-login-passkey').click();
  await expect(web).toHaveURL(`${base}/`);
  await expect(web.getByTestId('home')).toBeVisible();

  // Desktop Settings shows the audit trail and the Access status (not configured on localhost).
  await desk.getByTestId('nav-settings').click();
  await desk.getByTestId('settings-tab-remote').click();
  await desk.getByTestId('settings-section-web-access').scrollIntoViewIfNeeded();
  await expect(desk.getByTestId('web-access-state')).toHaveText('Not configured');
  await desk
    .getByTestId('settings-section-web-access')
    .screenshot({ path: join(SHOTS, 'web-settings-desktop.png') });

  // (the refused pairing code and the signed-out fetch above log 403 / 401 resource errors on purpose)
  expect(consoleErrors.filter((e) => !/favicon|manifest|Failed to load resource/i.test(e))).toEqual([]);
});
