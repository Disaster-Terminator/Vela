import { expect, test, type Page } from "@playwright/test";

const appBaseUrl = process.env.VELA_WEB_BASE_URL ?? "http://127.0.0.1:5173";
const now = "2026-05-26T12:00:00.000Z";

async function installExecutingTaskRoutes(page: Page, taskId: string, calls: string[]) {
  await page.route(`**/api/tasks/${taskId}/snapshot`, async (route) => {
    await route.fulfill({
      json: {
        task: {
          id: taskId,
          title: "Composer action visual check",
          stage: "executing",
          createdAt: now,
          updatedAt: now
        },
        artifacts: [],
        events: [
          {
            id: "event-1",
            type: "message_received",
            stage: "executing",
            payload: { role: "user", message: "Keep the composer button language unified." },
            createdAt: now
          }
        ],
        permissions: [],
        controls: {
          canAcceptPlan: false,
          canRun: false,
          canStop: true,
          canVerify: false,
          canRetry: false,
          canCreatePr: false
        },
        pr: { status: "not_ready", url: null },
        runtime: {
          status: "running",
          worktree: { branch: "task/composer-action-visual" },
          controls: { canSteer: true, canStop: true, canCreatePr: false }
        },
        logs: { lines: [] }
      }
    });
  });

  await page.route(`**/api/tasks/${taskId}/stream?live=1`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: ": composer fixture\n\n"
    });
  });

  await page.route(`**/api/tasks/${taskId}/abort`, async (route) => {
    calls.push("abort");
    await route.fulfill({ json: { accepted: true } });
  });

  await page.route(`**/api/tasks/${taskId}/messages`, async (route) => {
    calls.push(`message:${route.request().postDataJSON().message}`);
    await route.fulfill({ json: { accepted: true } });
  });
}

test("task composer uses one primary button for stop when empty and send when drafting", async ({ page }) => {
  const taskId = "composer-action-fixture";
  const calls: string[] = [];
  await installExecutingTaskRoutes(page, taskId, calls);

  await page.goto(`${appBaseUrl}/tasks/${taskId}`);
  await page.setViewportSize({ width: 1280, height: 720 });

  const composer = page.locator('[data-vela-api="task-input"]');
  const textarea = composer.locator('textarea[name="message"]');
  const primaryAction = composer.locator('[data-composer-primary-action="true"]');

  await expect(primaryAction).toHaveAttribute("data-action", "stop");
  await expect(primaryAction).toContainText("Stop");
  await expect(composer.locator('[data-action="send"]')).toHaveCount(0);
  await expect(composer.locator('[data-action="stop"]')).toHaveCount(1);

  await textarea.fill("ship this interaction");
  await expect(primaryAction).toHaveAttribute("data-action", "send");
  await expect(primaryAction).toContainText("Send");
  await expect(composer.locator('[data-action="stop"]')).toHaveCount(0);

  await primaryAction.click();
  await expect.poll(() => calls).toEqual(["message:ship this interaction"]);
});
