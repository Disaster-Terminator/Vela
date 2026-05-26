import { expect, test, type Page } from "@playwright/test";

const appBaseUrl = process.env.VELA_WEB_BASE_URL ?? "http://127.0.0.1:5173";
const taskId = "prompt-events-fixture";

declare global {
  interface Window {
    __velaEventSourceUrls?: string[];
  }
}

type CapturedRequests = {
  createdRequirements: string[];
  taskMessages: string[];
  permissionReplies: unknown[];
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
  const captured: CapturedRequests = { createdRequirements: [], taskMessages: [], permissionReplies: [] };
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

  await page.route(`**/api/tasks/${taskId}/permissions`, async (route) => {
    captured.permissionReplies.push(await route.request().postDataJSON());
    await route.fulfill({ status: 202, json: { accepted: true } });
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
  await expect(page.getByText("Runs in isolated task worktree")).toBeVisible();
  await expect(page.locator(".topbar-meta").getByText("context_ready", { exact: true })).toBeVisible();
  await expect(page.getByText("must-not-render")).toHaveCount(0);
  await page.getByRole("button", { name: "允许一次" }).click();
  await expect.poll(() => captured.permissionReplies).toEqual([{ permissionId: "perm-public-1", reply: "once" }]);

  const message = page.getByRole("textbox", { name: "请求更改或提出问题" });
  await message.fill("保留正文下方位置");
  await message.press("Enter");

  await expect.poll(() => captured.taskMessages).toEqual(["保留正文下方位置"]);
});

test("home starter card fills the composer and shows submit feedback before navigation", async ({ page }) => {
  const now = "2026-05-24T00:00:00.000Z";
  let releaseCreateTask: (() => void) | undefined;
  const createTaskStarted = new Promise<void>((resolve) => {
    releaseCreateTask = resolve;
  });
  const capturedRequirements: string[] = [];

  await page.route("**/api/tasks**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname !== "/api/tasks") {
      await route.fallback();
      return;
    }
    if (request.method() === "GET") {
      await route.fulfill({ json: { tasks: [], total: 0 } });
      return;
    }
    if (request.method() === "POST") {
      capturedRequirements.push((await request.postDataJSON()).requirement);
      await createTaskStarted;
      await route.fulfill({
        json: {
          task: {
            id: taskId,
            title: "Starter task fixture",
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

  await page.goto(appBaseUrl);
  const starter = page.getByRole("button", { name: /文章详情页新增字数统计/ });
  await starter.click();

  await expect(page.getByRole("textbox", { name: "Requirement" })).toHaveValue(/文章详情页新增字数统计/);
  await expect(page.getByRole("button", { name: "Creating task" })).toBeDisabled();
  await expect.poll(() => capturedRequirements).toEqual(["文章详情页新增字数统计，并展示预计阅读时间。"]);

  releaseCreateTask?.();
  await expect(page).toHaveURL(new RegExp(`/tasks/${taskId}$`));
});

test("create PR shows pending feedback and updates to the created PR state", async ({ page }) => {
  const now = "2026-05-24T00:00:00.000Z";
  const prTaskId = "create-pr-feedback-fixture";
  let prCreated = false;
  let releaseCreatePr: (() => void) | undefined;
  const createPrMayResolve = new Promise<void>((resolve) => {
    releaseCreatePr = resolve;
  });

  await page.addInitScript(() => {
    class EmptyEventSource {
      constructor(public url: string) {}
      addEventListener() {}
      removeEventListener() {}
      close() {}
    }

    Object.defineProperty(window, "EventSource", {
      configurable: true,
      writable: true,
      value: EmptyEventSource
    });
  });

  await page.route(`**/api/tasks/${prTaskId}/snapshot`, async (route) => {
    await route.fulfill({
      json: {
        task: {
          id: prTaskId,
          title: "Create PR feedback",
          stage: prCreated ? "pr_created" : "pr_ready",
          createdAt: now,
          updatedAt: prCreated ? "2026-05-24T00:02:00.000Z" : now
        },
        artifacts: [],
        events: [{ id: "event-1", type: "message_received", stage: "created", payload: { requirement: "创建 PR 反馈" } }],
        permissions: [],
        controls: {
          canAcceptPlan: false,
          canRun: false,
          canStop: false,
          canVerify: false,
          canRetry: false,
          canCreatePr: !prCreated
        },
        pr: {
          status: prCreated ? "created" : "ready",
          url: prCreated ? "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/42" : null
        },
        diff: {
          files: ["frontend/src/routes/Article/Article.jsx"],
          unifiedDiff: "+wordCount",
          source: "change_artifact"
        },
        logs: { lines: ["2026-05-24T00:00:01.000Z pr_ready stage_transitioned"] },
        runtime: {
          status: "completed",
          worktree: { branch: "task/create-pr-feedback-fixture" },
          controls: { canSteer: true, canStop: false, canCreatePr: !prCreated }
        }
      }
    });
  });

  await page.route(`**/api/tasks/${prTaskId}/stream?live=1`, async (route) => {
    await route.fulfill({ status: 200, contentType: "text/event-stream", body: ": create pr fixture\n\n" });
  });

  await page.route(`**/api/tasks/${prTaskId}/pr`, async (route) => {
    await createPrMayResolve;
    prCreated = true;
    await route.fulfill({
      json: {
        task: { id: prTaskId, title: "Create PR feedback", stage: "pr_created", createdAt: now, updatedAt: "2026-05-24T00:02:00.000Z" },
        pr: { status: "created", url: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/42" }
      }
    });
  });

  await page.goto(`${appBaseUrl}/tasks/${prTaskId}`);
  const createButton = page.getByRole("button", { name: "创建 PR" });
  await createButton.click();

  await expect(page.getByRole("button", { name: "创建中" })).toBeDisabled();
  releaseCreatePr?.();
  await expect(page.getByRole("link", { name: /查看 PR/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /#42/ })).toBeVisible();
});

test("task question request uses one-question wizard and submits all answers together", async ({ page }) => {
  const now = "2026-05-24T00:00:00.000Z";
  const questionTaskId = "question-wizard-fixture";
  const capturedAnswers: unknown[] = [];
  let releaseQuestionAnswer: (() => void) | undefined;
  const questionAnswerMayResolve = new Promise<void>((resolve) => {
    releaseQuestionAnswer = resolve;
  });

  await page.addInitScript(() => {
    class EmptyEventSource {
      url: string;
      constructor(url: string) {
        this.url = url;
      }
      addEventListener() {}
      removeEventListener() {}
      close() {}
    }

    Object.defineProperty(window, "EventSource", {
      configurable: true,
      writable: true,
      value: EmptyEventSource
    });
  });

  await page.route(`**/api/tasks/${questionTaskId}/snapshot`, async (route) => {
    await route.fulfill({
      json: {
        task: {
          id: questionTaskId,
          title: "Question wizard visual check",
          stage: "clarifying",
          createdAt: now,
          updatedAt: now
        },
        artifacts: [],
        events: [
          {
            id: "event-user-1",
            type: "message_received",
            stage: "created",
            payload: { requirement: "文章详情页新增字数统计，并展示预计阅读时间。" }
          },
          {
            id: "event-question-1",
            type: "message_received",
            stage: "clarifying",
            payload: {
              subtype: "question_requested",
              questionId: "que_public_1",
              questions: [
                {
                  header: "展示位置",
                  question: "派生信息应该展示在页面的哪个位置？",
                  options: [
                    { label: "标题下方", description: "靠近文章元信息，读者更容易发现。", recommended: true },
                    { label: "正文末尾", description: "不打断阅读主路径。" }
                  ]
                },
                {
                  header: "空正文状态",
                  question: "正文为空时应该如何展示字数和预计阅读时间？",
                  options: [
                    { label: "显示 0 字 / 0 分钟", description: "保留字段稳定性。" },
                    { label: "隐藏派生信息", description: "减少空状态噪音。" }
                  ]
                }
              ]
            }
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
          status: "waiting_for_question",
          worktree: { branch: "task/question-wizard-fixture" },
          controls: { canSteer: false, canStop: true, canCreatePr: false }
        }
      }
    });
  });

  await page.route(`**/api/tasks/${questionTaskId}/questions`, async (route) => {
    capturedAnswers.push(await route.request().postDataJSON());
    await questionAnswerMayResolve;
    await route.fulfill({ status: 202, json: { accepted: true } });
  });

  await page.goto(`${appBaseUrl}/tasks/${questionTaskId}`);

  const wizard = page.locator('[data-question-wizard="true"]');
  await expect(wizard).toHaveAttribute("data-current-question-index", "0");
  await expect.poll(async () => Math.round((await wizard.boundingBox())?.height ?? 0)).toBeLessThanOrEqual(Math.round((page.viewportSize()?.height ?? 720) * 0.5));
  await expect.poll(async () => wizard.evaluate((element) => getComputedStyle(element).overflowY)).not.toBe("auto");
  await expect(wizard.locator('[data-question-progress-segment="0"]')).toHaveAttribute("data-state", "active");
  await expect(wizard.getByText("派生信息应该展示在页面的哪个位置？")).toBeVisible();
  await expect(wizard.getByText("推荐")).toBeVisible();
  await expect(wizard.locator('[data-action="open-custom-answer"]')).toBeVisible();
  await expect(wizard.locator('[data-custom-answer-input="true"]')).toHaveCount(0);
  await expect(wizard.getByRole("button", { name: "继续" })).toBeVisible();
  await expect(wizard.getByText("正文为空时应该如何展示字数和预计阅读时间？")).toHaveCount(0);

  const firstOptionBox = await wizard.locator('[data-question-option="标题下方"]').boundingBox();
  const secondOptionBox = await wizard.locator('[data-question-option="正文末尾"]').boundingBox();
  expect(firstOptionBox).toBeTruthy();
  expect(secondOptionBox).toBeTruthy();
  expect(Math.abs((firstOptionBox?.x ?? 0) - (secondOptionBox?.x ?? 0))).toBeLessThanOrEqual(2);
  expect((secondOptionBox?.y ?? 0) - (firstOptionBox?.y ?? 0)).toBeGreaterThan(8);

  await wizard.locator('[data-action="open-custom-answer"]').click();
  await expect(wizard.locator('[data-custom-answer-input="true"]')).toBeVisible();
  await wizard.locator('[data-custom-answer-input="true"]').fill("放在作者信息后面");

  await page.locator('[data-question-option="标题下方"]').click();
  await expect(wizard).toHaveAttribute("data-current-question-index", "1");
  await expect(wizard.getByText("正文为空时应该如何展示字数和预计阅读时间？")).toBeVisible();
  await expect(wizard.locator('[data-question-progress-segment="0"]')).toHaveAttribute("data-answered", "true");
  await expect(wizard.locator('[data-question-progress-segment="0"]')).toHaveAttribute("data-state", "answered");
  await expect(wizard.locator('[data-question-progress-segment="1"]')).toHaveAttribute("data-state", "active");

  await wizard.getByRole("button", { name: "上一步" }).click();
  await expect(wizard.locator('[data-custom-answer-input="true"]')).toHaveCount(0);
  await expect(wizard.locator('[data-action="open-custom-answer"]')).toHaveAttribute("data-has-draft", "true");
  await wizard.locator('[data-action="open-custom-answer"]').click();
  await expect(wizard.locator('[data-custom-answer-input="true"]')).toHaveValue("放在作者信息后面");
  await page.locator('[data-question-option="标题下方"]').click();
  await expect(wizard).toHaveAttribute("data-current-question-index", "1");

  await page.locator('[data-question-option="显示 0 字 / 0 分钟"]').click();
  await expect(page.locator('[data-question-confirmation="true"]')).toBeVisible();
  await expect(page.getByText("标题下方")).toBeVisible();
  await expect(page.getByText("显示 0 字 / 0 分钟")).toBeVisible();

  const confirmButton = page.locator('[data-action="answer-question"]');
  await confirmButton.dblclick();
  await expect(confirmButton).toHaveText("提交中");
  await expect(confirmButton).toBeDisabled();
  await expect.poll(() => capturedAnswers.length).toBe(1);
  releaseQuestionAnswer?.();
  await expect.poll(() => capturedAnswers).toEqual([{ questionId: "que_public_1", answers: [["标题下方"], ["显示 0 字 / 0 分钟"]] }]);
  await expect(confirmButton).toHaveText("提交中");
  await expect(confirmButton).toBeDisabled();
});

test("task permission prompt uses explicit web stages instead of exposing reject input by default", async ({ page }) => {
  const now = "2026-05-24T00:00:00.000Z";
  const permissionTaskId = "permission-stage-fixture";

  await page.addInitScript(() => {
    class EmptyEventSource {
      url: string;
      constructor(url: string) {
        this.url = url;
      }
      addEventListener() {}
      removeEventListener() {}
      close() {}
    }

    Object.defineProperty(window, "EventSource", {
      configurable: true,
      writable: true,
      value: EmptyEventSource
    });
  });

  await page.route(`**/api/tasks/${permissionTaskId}/snapshot`, async (route) => {
    await route.fulfill({
      json: {
        task: {
          id: permissionTaskId,
          title: "Permission prompt visual check",
          stage: "waiting_permission",
          createdAt: now,
          updatedAt: now
        },
        artifacts: [],
        events: [],
        permissions: [
          {
            id: "perm-stage-1",
            title: "Run tests",
            command: "pnpm test",
            risk: "Runs in isolated task worktree",
            patterns: ["pnpm test"],
            always: ["pnpm test"]
          }
        ],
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
          status: "waiting_for_permission",
          worktree: { branch: "task/permission-stage-fixture" },
          controls: { canSteer: false, canStop: true, canCreatePr: false }
        }
      }
    });
  });

  await page.goto(`${appBaseUrl}/tasks/${permissionTaskId}`);

  const prompt = page.locator('[data-ai-event-card="permission"]');
  await expect(prompt).toHaveAttribute("data-permission-stage", "overview");
  await expect(prompt.locator('textarea[name="permission-reject-message"]')).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "请求更改或提出问题" })).toHaveCount(0);
  const overviewBox = await prompt.boundingBox();
  expect(overviewBox).toBeTruthy();
  expect(Math.round(overviewBox?.height ?? 9999)).toBeLessThanOrEqual(Math.round((page.viewportSize()?.height ?? 720) * 0.44));
  await expect.poll(async () => prompt.evaluate((element) => getComputedStyle(element).overflowY)).not.toBe("auto");

  await prompt.getByRole("button", { name: "拒绝" }).click();
  await expect(prompt).toHaveAttribute("data-permission-stage", "reject");
  await expect(prompt.locator('textarea[name="permission-reject-message"]')).toBeVisible();
  const rejectBox = await prompt.boundingBox();
  expect(Math.abs(Math.round((rejectBox?.height ?? 0) - (overviewBox?.height ?? 0)))).toBeLessThanOrEqual(2);
  await prompt.locator('textarea[name="permission-reject-message"]').fill("命令范围太宽");
  await prompt.getByRole("button", { name: "返回" }).click();

  await expect(prompt).toHaveAttribute("data-permission-stage", "overview");
  await expect(prompt.locator('textarea[name="permission-reject-message"]')).toHaveCount(0);
  await prompt.getByRole("button", { name: "始终允许" }).click();
  await expect(prompt).toHaveAttribute("data-permission-stage", "always");
  await expect(prompt.getByRole("button", { name: "确认始终允许" })).toBeVisible();
  const alwaysBox = await prompt.boundingBox();
  expect(Math.abs(Math.round((alwaysBox?.height ?? 0) - (overviewBox?.height ?? 0)))).toBeLessThanOrEqual(2);
});

test("historical task without runtime binding automatically relaunches as a runtime task", async ({ page }) => {
  const now = "2026-05-24T00:00:00.000Z";
  const historicalTaskId = "historical-without-runtime";
  const relaunchedTaskId = "runtime-relaunch-fixture";
  const capturedRequirements: string[] = [];

  await page.addInitScript(() => {
    class EmptyEventSource {
      url: string;
      constructor(url: string) {
        this.url = url;
      }
      addEventListener() {}
      removeEventListener() {}
      close() {}
    }

    Object.defineProperty(window, "EventSource", {
      configurable: true,
      writable: true,
      value: EmptyEventSource
    });
  });

  await page.route(`**/api/tasks/${historicalTaskId}/snapshot`, async (route) => {
    await route.fulfill({
      json: {
        task: {
          id: historicalTaskId,
          title: "历史任务缺少运行时绑定",
          stage: "clarifying",
          createdAt: now,
          updatedAt: now
        },
        artifacts: [],
        events: [
          {
            id: "event-user-historical",
            type: "message_received",
            stage: "created",
            payload: { requirement: "文章详情页新增字数统计，并展示预计阅读时间。" }
          }
        ],
        permissions: [],
        controls: {
          canAcceptPlan: false,
          canRun: false,
          canStop: false,
          canVerify: false,
          canRetry: false,
          canCreatePr: false
        },
        pr: { status: "not_ready", url: null },
        runtime: null
      }
    });
  });

  await page.route(`**/api/tasks/${relaunchedTaskId}/snapshot`, async (route) => {
    await route.fulfill({
      json: {
        task: {
          id: relaunchedTaskId,
          title: "Runtime relaunch fixture",
          stage: "clarifying",
          createdAt: now,
          updatedAt: now
        },
        artifacts: [],
        events: [
          {
            id: "event-user-relaunched",
            type: "message_received",
            stage: "created",
            payload: { requirement: "文章详情页新增字数统计，并展示预计阅读时间。" }
          }
        ],
        permissions: [],
        controls: {
          canAcceptPlan: false,
          canRun: false,
          canStop: false,
          canVerify: false,
          canRetry: false,
          canCreatePr: false
        },
        pr: { status: "not_ready", url: null },
        runtime: {
          status: "ready",
          worktree: { branch: "vela/runtime-relaunch-fixture" },
          currentAttemptId: null,
          attempts: [],
          controls: { canSteer: false, canStop: false }
        }
      }
    });
  });

  await page.route("**/api/tasks", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "POST" && url.pathname === "/api/tasks") {
      capturedRequirements.push((await request.postDataJSON()).requirement);
      await route.fulfill({
        json: {
          task: {
            id: relaunchedTaskId,
            title: "Runtime relaunch fixture",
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

  await page.goto(`${appBaseUrl}/tasks/${historicalTaskId}`);

  await expect(page.getByRole("textbox", { name: "请求更改或提出问题" })).toHaveCount(0);
  await expect.poll(() => capturedRequirements).toEqual(["文章详情页新增字数统计，并展示预计阅读时间。"]);
  await expect(page).toHaveURL(new RegExp(`/tasks/${relaunchedTaskId}$`));
  await expect(page.locator("[data-runtime-binding-warning]")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "请求更改或提出问题" })).toBeVisible();
  expect(capturedRequirements).toEqual(["文章详情页新增字数统计，并展示预计阅读时间。"]);
});
