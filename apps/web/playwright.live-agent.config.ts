import { defineConfig, devices } from '@playwright/test';

const webPort = process.env.VELA_WEB_PORT ?? '5173';
const webBaseUrl = process.env.VELA_WEB_BASE_URL ?? `http://127.0.0.1:${webPort}`;

export default defineConfig({
  testDir: './e2e',
  testMatch: ['live-agent-cycle.spec.ts'],
  outputDir: '../../.vela/evidence/live-agent-playwright-results',
  reporter: [['list'], ['html', { outputFolder: '../../.vela/evidence/live-agent-playwright-report' }]],
  workers: 1,
  fullyParallel: false,
  use: {
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure'
  },
  webServer: {
    command: `node ../../scripts/dev-runtime.mjs --web --web-port ${webPort}`,
    url: webBaseUrl,
    reuseExistingServer: !process.env.CI,
    timeout: 30000
  },
  projects: [
    {
      name: 'live-agent-chromium',
      use: { ...devices['Desktop Chrome'] }
    }
  ]
});
