import { expect, test } from "@playwright/test";

const appBaseUrl = process.env.VELA_WEB_BASE_URL ?? "http://127.0.0.1:5173";

test("Vela home remains the entry, then created tasks enter the protected OpenCode shell route", async ({ page }) => {
  const taskId = "opencode-shell-fixture";
  let shellTargetRequests = 0;

  await page.route("**/api/runtime/status", async (route) => {
    await route.fulfill({ json: { mode: "full_runtime", missing: [] } });
  });
  await page.route("**/api/tasks?view=active", async (route) => {
    await route.fulfill({ json: { tasks: [], total: 0 } });
  });
  await page.route("**/api/tasks", async (route) => {
    if (route.request().method() !== "POST") {
      await route.fallback();
      return;
    }
    await route.fulfill({ json: { task: { id: taskId } } });
  });
  await page.route(`**/api/tasks/${taskId}/shell-target`, async (route) => {
    shellTargetRequests += 1;
    await route.fulfill({
      json: {
        schemaVersion: "vela.task_shell_target.v1",
        taskId,
        mode: "opencode_app",
        href: `/opencode-shell-fixture?task=${taskId}`,
        runtimeStatus: shellTargetRequests === 1 ? "ready" : "executing",
        sessionBound: shellTargetRequests > 1
      }
    });
  });

  await page.goto(appBaseUrl);
  await expect(page).toHaveURL(appBaseUrl);
  await expect(page.getByPlaceholder("描述任务")).toBeVisible();
  await page.getByPlaceholder("描述任务").fill("文章详情页新增字数统计");
  await page.getByRole("button", { name: "开始任务" }).click();

  await expect(page).toHaveURL(new RegExp(`/opencode-shell-fixture\\?task=${taskId}&vela_home_url=http%3A%2F%2F127\\.0\\.0\\.1%3A5173$`));
  expect(shellTargetRequests).toBeGreaterThan(1);
  await expect(page.locator("iframe")).toHaveCount(0);
  await expect(page.locator('[data-question-wizard="true"]')).toHaveCount(0);
});
