import { defineConfig, devices } from '@playwright/test';

const isCI = !!process.env.CI;

export default defineConfig({
  testDir: './test/e2e',
  timeout: 30000,
  retries: 0,  // No retries — flaky tests are bugs, not tests to retry
  workers: 1,  // One browser at a time so you can watch
  use: {
    headless: isCI,  // Headed locally so you can watch; headless in CI
    viewport: { width: 1500, height: 750 },
    deviceScaleFactor: 1,
    screenshot: 'only-on-failure',
    launchOptions: {
      slowMo: isCI ? 0 : 200,  // Slow enough to see, fast enough not to crawl
    },
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: 'node test/fixtures/server.js',
    port: 3777,
    reuseExistingServer: true,
  },
});
