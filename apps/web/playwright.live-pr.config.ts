import { defineConfig, devices } from '@playwright/test';

const webPort = process.env.VELA_WEB_PORT ?? '5173';
const webBaseUrl = process.env.VELA_WEB_BASE_URL ?? `http://127.0.0.1:${webPort}`;
const outputDir = process.env.VELA_PLAYWRIGHT_OUTPUT_DIR ?? '../../.vela/evidence/live-pr-playwright-results';
const reportDir = process.env.VELA_PLAYWRIGHT_REPORT_DIR ?? '../../.vela/evidence/live-pr-playwright-report';
const fixedRuntime = process.env.VELA_FIXED_RUNTIME === '1';

export default defineConfig({
  testDir: './e2e',
  testMatch: ['live-pr-acceptance.spec.ts'],
  outputDir,
  reporter: [['list'], ['html', { outputFolder: reportDir }]],
  workers: 1,
  fullyParallel: false,
  use: {
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure'
  },
  webServer: {
    command: `node ../../scripts/dev-runtime.mjs --web${fixedRuntime ? ' --fixed' : ''} --web-port ${webPort}`,
    url: webBaseUrl,
    reuseExistingServer: !process.env.CI && !fixedRuntime,
    timeout: 30000
  },
  projects: [
    {
      name: 'live-pr-chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 720 },
        launchOptions: {
          args: ['--window-position=40,40', '--window-size=1280,720']
        }
      }
    }
  ]
});
