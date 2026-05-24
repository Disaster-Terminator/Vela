import { expect, test, type Page } from "@playwright/test";

const appBaseUrl = "http://127.0.0.1:5173";
const taskId = "prompt-events-fixture";

type CapturedRequests = {
  createdRequirements: string[];
  taskMessages: string[];
};

async function installEventSourceMock(page: Page) {
  await page.addInitScript(() => {
    class MockEventSource {
      url: string;
      listeners: Record<string, Array<(event: MessageEvent) => void>> = {};

      constructor(url: string) {
        this.url = url;
        window.__velaEventSourceUrls = [...(window.__velaEventSourceUrls ?? []), url];
        setTimeout(() => {
          this.dispatch("new_transcript_entry", {
            id: "stream-message-1",
            type: "new_transcript_entry",
            role: "assistant",
            text: "Vela 已收到需求，正在收集上下文。"
          });
          this.dispatch("artifact_recorded", {
            id: "stream-artifact-1",
            type: "artifact_recorded",
            kind: "context_manifest",
            selectedFiles: ["frontend/src/routes/Article/Article.jsx"]
          });
          this.dispatch("permission_requested", {
            id: "perm-public-1",
            type: "permission_requested",
            title: "Allow test command",
            command: "pnpm test",
            risk: "Runs in isolated task worktree",
            rawSessionId: "must-not-render"
          });
          this.dispatch("task_stage_changed", {
            id: "stream-stage-1",
            type: "task_stage_changed",
            newStage: "context_ready"
          });
        }, 50);
      }

      addEventListener(type: string, listener: (event: MessageEvent) => void) {
        this.listeners[type] = [...(this.listeners[type] ?? []), listener];
      }

      removeEventListener(type: string, listener: (event: MessageEvent) => void) {
        this.listeners[type] = (this.listeners[type] ?? []).filter((entry) => entry !== listener);
      }

      close() {}

      dispatch(type: string, payload: unknown) {
        for (const listener of this.listeners[type] ?? []) {
          listener({ data: JSON.stringify(payload) } as MessageEvent);
        }
      }
    }

    Object.defineProperty(window, "EventSource", {
      configurable: true,
      writable: true,
      value: MockEventSource
    });
  });
}

async function setupApiRoutes(page: Page): Promise<CapturedRequests> {
  const captured: CapturedRequests = { createdRequirements: [], taskMessages: [] };
  const now = "2026-05-24T00:00:00.000Z";

  await page.route("**/api/tasks", async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      await route.fulfill({ json: { tasks: [] } });
      return;
    }
    if (request.method() === "POST") {
      captured.createdRequirements.push((await request.postDataJSON()).requirement);
      await route.fulfill({
        json: {
          task: {
            id: taskId,
            title: "文章详情页新增字数统计",
            stage: "created",
            createdAt: now,
            updatedAt: now
          },
          artifacts: []
        }
      });
      return;
    }
    await route.fallback();
  });

  await page.route(`**/api/tasks/${taskId}/snapshot`, async (route) => {
    await route.fulfill({
      json: {
        task: {
          id: taskId,
          title: "文章详情页新增字数统计",
          stage: "created",
          createdAt: now,
          updatedAt: now
        },
        artifacts: [],
        events: [{ id: "event-1", type: "message_received", stage: "created", payload: { requirement: "文章详情页新增字数统计" } }],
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
          status: "executing",
          worktree: { branch: "task/prompt-events-fixture" },
          controls: { canSteer: true, canStop: true, canCreatePr: false }
        }
      }
    });
  });

  await page.route(`**/api/tasks/${taskId}/messages`, async (route) => {
    captured.taskMessages.push((await route.request().postDataJSON()).message);
    await route.fulfill({ status: 202, json: { accepted: true, forwardedToExecution: true } });
  });

  return captured;
}

test("home prompt creates a task, task page applies live Vela events, and Enter sends steering", async ({ page }) => {
  await installEventSourceMock(page);
  const captured = await setupApiRoutes(page);

  await page.goto(appBaseUrl);
  const requirement = page.getByRole("textbox", { name: "Requirement" });
  await requirement.fill("文章详情页新增字数统计");
  await requirement.press("Enter");

  await expect.poll(() => captured.createdRequirements).toEqual(["文章详情页新增字数统计"]);
  await expect(page).toHaveURL(new RegExp(`/tasks/${taskId}$`));
  await expect(page.getByText("Vela 已收到需求，正在收集上下文。")).toBeVisible();
  await expect(page.getByText("Context evidence: frontend/src/routes/Article/Article.jsx")).toBeVisible();
  await expect(page.getByText("Allow test command")).toBeVisible();
  await expect(page.locator(".topbar-meta").getByText("context_ready", { exact: true })).toBeVisible();
  await expect(page.getByText("must-not-render")).toHaveCount(0);

  const message = page.getByRole("textbox", { name: "请求更改或提出问题" });
  await message.fill("保留正文下方位置");
  await message.press("Enter");

  await expect.poll(() => captured.taskMessages).toEqual(["保留正文下方位置"]);
});
