import { expect, test } from "@playwright/test";

const appBaseUrl = process.env.VELA_WEB_BASE_URL ?? "http://127.0.0.1:5173";
const questionTaskId = process.env.VELA_LIVE_QUESTION_TASK_ID;
const permissionTaskId = process.env.VELA_LIVE_PERMISSION_TASK_ID;

test.skip(!questionTaskId || !permissionTaskId, "set VELA_LIVE_QUESTION_TASK_ID and VELA_LIVE_PERMISSION_TASK_ID to verify live blocking UI");

test("live task page renders OpenCode question and permission blocking interactions", async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
    }
  });

  await page.goto(`${appBaseUrl}/tasks/${questionTaskId}`);
  const wizard = page.locator('[data-question-wizard="true"]');
  await expect(wizard).toBeVisible();
  await expect(wizard.getByText("哪些页面需要改？")).toBeVisible();
  await expect(wizard.locator('[data-question-option="Article"]')).toBeVisible();
  await expect(wizard.locator('[data-question-option="Profile"]')).toBeVisible();
  await expect(wizard.locator('[data-action="open-custom-answer"]')).toBeVisible();
  await expect(page.getByRole("textbox", { name: "请求更改或提出问题" })).toHaveCount(0);

  await page.goto(`${appBaseUrl}/tasks/${permissionTaskId}`);
  const permission = page.locator('[data-ai-event-card="permission"]');
  await expect(permission).toBeVisible();
  await expect(permission.getByText("git push origin main")).toBeVisible();
  await expect(permission.getByRole("button", { name: "允许一次" })).toBeVisible();
  await expect(permission.getByRole("button", { name: "始终允许" })).toBeVisible();
  await expect(permission.getByRole("button", { name: "拒绝" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "请求更改或提出问题" })).toHaveCount(0);

  expect(consoleErrors).toEqual([]);
});
