import { defineConfig, devices } from '@playwright/test';

const webPort = process.env.VELA_WEB_PORT ?? '5173';
const webBaseUrl = process.env.VELA_WEB_BASE_URL ?? `http://127.0.0.1:${webPort}`;

export default defineConfig({
  testDir: './e2e',
  testIgnore: ['live-pr-acceptance.spec.ts'],
  outputDir: '../../.vela/evidence/playwright-results',
  reporter: [['list'], ['html', { outputFolder: '../../.vela/evidence/playwright-report' }]],
  use: {
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure'
  },
  webServer: {
    command: `node ../../scripts/dev-runtime.mjs --web --port ${webPort}`,
    url: webBaseUrl,
    reuseExistingServer: !process.env.CI,
    timeout: 30000
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] }
    }
  ]
});
