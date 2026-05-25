import { defineConfig, devices } from '@playwright/test';

const webPort = process.env.VELA_WEB_PORT ?? '5173';
const webBaseUrl = process.env.VELA_WEB_BASE_URL ?? `http://127.0.0.1:${webPort}`;

export default defineConfig({
  testDir: './e2e',
  outputDir: '../../.omo/evidence/playwright-results',
  reporter: [['list'], ['html', { outputFolder: '../../.omo/evidence/playwright-report' }]],
  use: {
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure'
  },
  webServer: {
    command: `pnpm --filter @vela/web dev -- --port ${webPort}`,
    url: webBaseUrl,
    reuseExistingServer: !process.env.CI
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] }
    }
  ]
});
