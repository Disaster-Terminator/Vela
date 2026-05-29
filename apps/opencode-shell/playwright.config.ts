import { defineConfig, devices } from "@playwright/test"

const shellPort = process.env.VELA_OPENCODE_SHELL_PORT ?? "5174"
const shellBaseUrl = process.env.VELA_OPENCODE_SHELL_BASE_URL ?? `http://127.0.0.1:${shellPort}`

export default defineConfig({
  testDir: "./e2e",
  outputDir: "../../.omo/evidence/opencode-shell-playwright-results",
  reporter: [["list"], ["html", { outputFolder: "../../.omo/evidence/opencode-shell-playwright-report" }]],
  use: {
    baseURL: shellBaseUrl,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: {
    command: `pnpm --filter @vela/opencode-shell exec vite --force --host 127.0.0.1 --port ${shellPort}`,
    url: shellBaseUrl,
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
})
