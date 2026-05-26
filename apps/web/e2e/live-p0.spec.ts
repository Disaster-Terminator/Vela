import { expect, test } from "@playwright/test";

const appBaseUrl = process.env.VELA_WEB_BASE_URL ?? "http://127.0.0.1:5173";
const taskId = process.env.VELA_LIVE_P0_TASK_ID;
const expectedPrUrl = process.env.VELA_LIVE_P0_PR_URL;

test.skip(!taskId, "set VELA_LIVE_P0_TASK_ID to verify a live completed PM-to-PR task page");

test("live completed PM-to-PR task exposes diff, verification, logs, and PR entry", async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
    }
  });

  await page.goto(`${appBaseUrl}/tasks/${taskId}`);

  await expect(page.locator("[data-delivery-report]")).toBeVisible();
  await expect(page.getByText("Summary")).toBeVisible();
  await expect(page.getByText("Testing")).toBeVisible();
  await expect(page.locator("[data-delivery-files-card]").getByText("frontend/src/routes/Article/Article.jsx")).toBeVisible();

  const reviewPanel = page.locator('[data-review-panel="open"]');
  await expect(reviewPanel).toBeVisible();
  await expect(reviewPanel).toHaveAttribute("data-active-tab", "diff");
  await expect(reviewPanel.locator('[data-file-path="frontend/src/routes/Article/Article.jsx"]')).toBeVisible();

  await page.locator('[data-panel-tab="verify"]').click();
  await expect(reviewPanel).toHaveAttribute("data-active-tab", "verify");
  await expect(reviewPanel.locator('[data-verify-line="true"]').first()).toBeVisible();

  await page.locator('[data-panel-tab="logs"]').click();
  await expect(reviewPanel).toHaveAttribute("data-active-tab", "logs");
  await expect(reviewPanel.locator('[data-log-line="true"]').first()).toBeVisible();

  if (expectedPrUrl) {
    await expect(page.locator(`[data-action="view-pr"][href="${expectedPrUrl}"]`)).toBeVisible();
    const prNumber = expectedPrUrl.match(/\/pull\/(\d+)(?:[/?#]|$)/)?.[1];
    if (prNumber) {
      await expect(page.getByRole("button", { name: new RegExp(`查看 PR\\s+#${prNumber}`) })).toBeVisible();
    }
  } else {
    await expect(page.locator('[data-action="view-pr"]')).toBeVisible();
  }
  await expect(page.locator('[data-action="create-pr"]')).toHaveCount(0);

  expect(consoleErrors).toEqual([]);
});
