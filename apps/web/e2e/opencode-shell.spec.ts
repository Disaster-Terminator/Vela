import { expect, test } from "@playwright/test";

const appBaseUrl = process.env.VELA_WEB_BASE_URL ?? "http://127.0.0.1:5173";
const now = "2026-05-31T00:00:00.000Z";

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
    await route.fulfill({
      json: {
        task: {
          id: taskId,
          title: "文章详情页新增字数统计",
          stage: "created",
          createdAt: now,
          updatedAt: now,
          archivedAt: null
        }
      }
    });
  });
  await page.route(`**/api/tasks/${taskId}/shell-target`, async (route) => {
    shellTargetRequests += 1;
    await route.fulfill({
      json: {
        schemaVersion: "vela.task_shell_target.v1",
        taskId,
        mode: "opencode_app",
        href: shellTargetRequests === 1 ? `/tasks/${taskId}` : `/opencode-shell-fixture?task=${taskId}`,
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

test("task shell handoff opens a concrete worktree shell URL even without a session-bound id", async ({ page }) => {
  const taskId = "pr-created-opencode-shell-fixture";

  await page.route(`**/api/tasks/${taskId}/shell-target`, async (route) => {
    await route.fulfill({
      json: {
        schemaVersion: "vela.task_shell_target.v1",
        taskId,
        mode: "opencode_app",
        href: `/opencode-pr-created-shell?task=${taskId}`,
        runtimeStatus: "ready",
        sessionBound: false
      }
    });
  });

  await page.goto(`${appBaseUrl}/tasks/${taskId}/run`);

  await expect(page).toHaveURL(new RegExp(`/opencode-pr-created-shell\\?task=${taskId}&vela_home_url=http%3A%2F%2F127\\.0\\.0\\.1%3A5173$`));
});

test("task shell handoff shows only a centered loading animation while waiting for OpenCode", async ({ page }) => {
  const taskId = "delayed-opencode-shell-fixture";
  let releaseShellTarget: (() => void) | undefined;
  const shellTargetReady = new Promise<void>((resolve) => {
    releaseShellTarget = resolve;
  });

  await page.route(`**/api/tasks/${taskId}/shell-target`, async (route) => {
    await shellTargetReady;
    await route.fulfill({
      json: {
        schemaVersion: "vela.task_shell_target.v1",
        taskId,
        mode: "opencode_app",
        href: `/opencode-shell-fixture?task=${taskId}`,
        runtimeStatus: "executing",
        sessionBound: true
      }
    });
  });

  await page.goto(`${appBaseUrl}/tasks/${taskId}/run`);

  const loadingState = page.locator('[data-route-state="task-shell-loading"]');
  await expect(loadingState).toBeVisible();
  await expect(loadingState.locator("[data-loading-spinner]")).toBeVisible();
  await expect(loadingState).not.toContainText("OpenCode");
  await expect(loadingState).not.toContainText("正在");
  await expect(loadingState).not.toContainText("任务会话");

  releaseShellTarget?.();
  await expect(page).toHaveURL(new RegExp(`/opencode-shell-fixture\\?task=${taskId}&vela_home_url=http%3A%2F%2F127\\.0\\.0\\.1%3A5173$`));
});

test("home keeps a just-created task visible when the first list refresh is stale", async ({ page }) => {
  const taskId = "fresh-task-fixture";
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
    await route.fulfill({
      json: {
        task: {
          id: taskId,
          title: "利用 updatedAt 显示最后编辑时间",
          stage: "created",
          createdAt: now,
          updatedAt: now,
          archivedAt: null
        }
      }
    });
  });
  await page.route(`**/api/tasks/${taskId}/shell-target`, async (route) => {
    await route.fulfill({
      json: {
        schemaVersion: "vela.task_shell_target.v1",
        taskId,
        mode: "opencode_app",
        href: `/tasks/${taskId}`,
        runtimeStatus: "created",
        sessionBound: false
      }
    });
  });

  await page.goto(appBaseUrl);
  await page.getByPlaceholder("描述任务").fill("利用 updatedAt 显示最后编辑时间");
  await page.getByRole("button", { name: "开始任务" }).click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${taskId}/run$`));

  await page.goto(appBaseUrl);
  await expect(page.getByText("利用 updatedAt 显示最后编辑时间")).toBeVisible();
  await expect(page.getByRole("button", { name: /文章详情页新增字数统计/ })).toHaveCount(0);
});
