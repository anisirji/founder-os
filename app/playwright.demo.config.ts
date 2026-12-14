import { defineConfig } from '@playwright/test';

/**
 * Live demo E2E (browser, not Electron): serves out/demo under the GitHub Pages base path and drives it in
 * Chromium. Run `pnpm test:e2e:demo` (builds the demo first). Needs `npx playwright install --only-shell chromium`.
 */
const PORT = Number(process.env.DEMO_E2E_PORT ?? 4317);

export default defineConfig({
  testDir: './tests/e2e-demo',
  timeout: 90_000,
  workers: 1,
  reporter: [['list']],
  outputDir: './.tmp/test-results-demo',
  use: {
    baseURL: `http://localhost:${PORT}/founder-os/`,
    trace: 'retain-on-failure',
    viewport: { width: 1360, height: 860 },
  },
  webServer: {
    command: `node scripts/serve-demo.mjs --port ${PORT} --base /founder-os/`,
    url: `http://localhost:${PORT}/founder-os/`,
    reuseExistingServer: false,
    timeout: 20_000,
  },
});
