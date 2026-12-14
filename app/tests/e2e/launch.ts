import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const APP_DIR = resolve(__dirname, '../..');

export interface Launched {
  app: ElectronApplication;
  page: Page;
  dataDir: string;
  close(): Promise<void>;
}

/**
 * Launches the built app (out/) with an isolated ANI_DATA_DIR under app/.tmp/e2e.
 * Pass `executablePath` to drive the packaged .app instead.
 */
export async function launchApp(
  opts: {
    executablePath?: string;
    /** keep the first-run wizard (default: skip it) */ onboarding?: boolean;
    /** extra environment variables for the app (e.g. ANI_WEB_PORT) */ env?: Record<string, string>;
  } = {},
): Promise<Launched> {
  const root = join(APP_DIR, '.tmp', 'e2e');
  mkdirSync(root, { recursive: true });
  const dataDir = mkdtempSync(join(root, 'data-'));
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  delete env.ELECTRON_RUN_AS_NODE; // some shells (IDE hosts) export it; Electron must run as an app
  env.ANI_DATA_DIR = dataDir;
  Object.assign(env, opts.env ?? {});
  const app = await electron.launch({
    ...(opts.executablePath ? { executablePath: opts.executablePath, args: [] } : { args: [APP_DIR] }),
    cwd: APP_DIR,
    env,
  });
  const page = await app.firstWindow();
  await page.waitForSelector('[data-testid="page-title"], [data-testid="onboarding"]');
  if (!opts.onboarding && (await page.getByTestId('onboarding').count())) {
    // First run shows the wizard (SPEC §12.8); most specs start from a set-up app.
    await page.evaluate(() => window.ani.run('set_preference', { key: 'firstrun.completed', value: true }));
    await page.waitForSelector('[data-testid="page-title"]');
  }
  return {
    app,
    page,
    dataDir,
    async close() {
      await app.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

/** Wait for the app shell; if the first-run wizard shows (SPEC §12.8), mark first run complete and continue. */
export async function skipOnboarding(page: Page): Promise<void> {
  await page.waitForSelector('[data-testid="page-title"], [data-testid="onboarding"]');
  if (await page.getByTestId('onboarding').count()) {
    await page.evaluate(() => window.ani.run('set_preference', { key: 'firstrun.completed', value: true }));
    await page.waitForSelector('[data-testid="page-title"]');
  }
}
