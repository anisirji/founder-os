import { defineConfig } from '@playwright/test';

/** Electron E2E. Run `pnpm test:e2e` (builds first). Tests launch out/main/index.js with a temp data dir. */
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  workers: 1,
  reporter: [['list']],
  outputDir: './.tmp/test-results',
  use: { trace: 'retain-on-failure' },
});
