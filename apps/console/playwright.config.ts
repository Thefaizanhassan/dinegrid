import { defineConfig, devices } from '@playwright/test';

const port = process.env.E2E_PORT ?? '8788';

/**
 * End-to-end tests against the real Worker (local D1 and R2 through `wrangler dev`) with the
 * built console on the same origin. `pnpm --filter @dinegrid/console e2e` builds and runs.
 */
export default defineConfig({
  testDir: './e2e',
  // The journey shares one database and builds on earlier steps.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node e2e/server.mjs',
    url: `http://127.0.0.1:${port}/api/v1/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
