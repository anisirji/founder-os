import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, expect, test } from '@playwright/test';
import { launchApp } from './launch';

const OUT = join(resolve(__dirname, '../..'), '.tmp', 'phone');

test('phone layout: every page and Settings tab at iPhone width, no sideways scroll', async () => {
  test.setTimeout(240_000);
  mkdirSync(OUT, { recursive: true });
  const l = await launchApp({ env: { ANI_WEB_PORT: '0' } });
  const desk = l.page;
  try {
    await desk.setViewportSize({ width: 1280, height: 860 });
    await desk.getByTestId('nav-settings').click();
    await desk.getByTestId('settings-tab-remote').click();
    const toggle = desk.getByTestId('settings-web-toggle');
    await toggle.getByRole('switch').click();
    await expect(desk.getByTestId('web-local-url')).toHaveText(/^http:\/\/localhost:\d+$/, {
      timeout: 15_000,
    });
    const base = (await desk.getByTestId('web-local-url').textContent())!;
    await desk.getByTestId('web-pair-new').click();
    const code = (await desk.getByTestId('web-pairing-code').textContent())!;

    const browser = await chromium.launch();
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const web = await ctx.newPage();
    await web.goto(base);
    await web.getByTestId('web-pair-code').fill(code);
    await web.getByTestId('web-pair-no-passkey').click();
    await web.screenshot({ path: join(OUT, 'login-password.png') });
    await web.getByTestId('web-trust-password').fill('4821');
    await web.getByTestId('web-trust-confirm').fill('4821');
    await web.getByTestId('web-pair-trust').click();
    await expect(web).toHaveURL(`${base}/`, { timeout: 15_000 });
    await web.waitForTimeout(2000);

    const report: string[] = [];
    const check = async (name: string) => {
      const r = await web.evaluate(() => {
        const vw = innerWidth;
        const bad: string[] = [];
        for (const el of document.querySelectorAll('body *')) {
          const b = el.getBoundingClientRect();
          if (!b.width || b.right <= vw + 1) continue;
          let clipped = false;
          for (let p = el.parentElement; p; p = p.parentElement) {
            const ox = getComputedStyle(p).overflowX;
            if (ox !== 'visible') {
              clipped = true;
              break;
            }
          }
          if (!clipped)
            bad.push(
              `${el.tagName.toLowerCase()}[${el.getAttribute('data-testid') ?? ''}] r=${Math.round(b.right)}`,
            );
          if (bad.length > 3) break;
        }
        // text squeezed into narrow columns: many-line blocks under 140px wide
        const narrow: string[] = [];
        for (const el of document.querySelectorAll('span,p,label')) {
          const b = el.getBoundingClientRect();
          const lh = parseFloat(getComputedStyle(el).lineHeight) || 16;
          if (b.width > 0 && b.width < 140 && b.height > lh * 3.5 && (el.textContent ?? '').length > 25)
            narrow.push(`"${(el.textContent ?? '').slice(0, 40)}" w=${Math.round(b.width)}`);
          if (narrow.length > 5) break;
        }
        return { sw: document.documentElement.scrollWidth, vw, bad, narrow };
      });
      report.push(`${name}: overflow=${r.sw > r.vw + 1} ${r.bad.join(' | ')} narrow=${r.narrow.join(' | ')}`);
      await web.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
    };
    for (const p of ['', 'inbox', 'timeline', 'goals', 'jobs']) {
      await web.goto(`${base}/#/${p}`);
      await web.waitForTimeout(1200);
      await check(`page-${p || 'home'}`);
    }
    await web.goto(`${base}/#/settings`);
    await web.waitForTimeout(1000);
    const tabs = await web
      .locator('[role=tab]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!));
    for (const t of tabs) {
      await web.getByTestId(t).click();
      await web.waitForTimeout(700);
      await check(t);
    }
    await test.info().attach('phone-layout-report', { body: report.join('\n'), contentType: 'text/plain' });
    expect(report.filter((r) => r.includes('overflow=true'))).toEqual([]);
    await browser.close();
  } finally {
    await l.close();
  }
});
