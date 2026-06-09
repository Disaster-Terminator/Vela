import { expect, test, type Page } from "@playwright/test";
import {
  answerVisibleQuestionWithFirstOption,
  approveVisiblePermissionOnce,
  createPrFromVisibleButton,
  submitPrefilledOpenCodePrompt
} from "./live-pr-harness";

const appBaseUrl = process.env.VELA_WEB_BASE_URL ?? "http://127.0.0.1:5173";
const taskId = "prompt-events-fixture";

type CapturedRequests = {
  createdRequirements: string[];
  taskMessages: string[];
  permissionReplies: unknown[];
};

async function setupApiRoutes(page: Page): Promise<CapturedRequests> {
  const captured: CapturedRequests = { createdRequirements: [], taskMessages: [], permissionReplies: [] };
  const now = "2026-05-24T00:00:00.000Z";
  let shellTargetRequests = 0;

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

  await page.route(`**/api/tasks/${taskId}/shell-target`, async (route) => {
    shellTargetRequests += 1;
    await route.fulfill({
      json: {
        schemaVersion: "vela.task_shell_target.v1",
        taskId,
        mode: "opencode_app",
        href: `/opencode-prompt-events?task=${taskId}`,
        runtimeStatus: shellTargetRequests === 1 ? "ready" : "executing",
        sessionBound: shellTargetRequests > 1
      }
    });
  });

  return captured;
}

test("home prompt creates a task and enters the OpenCode shell runtime", async ({ page }) => {
  const captured = await setupApiRoutes(page);

  await page.goto(appBaseUrl);
  const requirement = page.getByRole("textbox", { name: "描述任务" });
  await requirement.fill("文章详情页新增字数统计");
  await requirement.press("Enter");

  await expect.poll(() => captured.createdRequirements).toEqual(["文章详情页新增字数统计"]);
  await expect(page).toHaveURL(new RegExp(`/opencode-prompt-events\\?task=${taskId}&vela_home_url=http%3A%2F%2F127\\.0\\.0\\.1%3A5173$`));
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
  const starter = page.getByRole("button", { name: /保存草稿/ });
  await starter.click();

  await expect(page.getByRole("textbox", { name: "描述任务" })).toHaveValue(/保存草稿/);
  await expect(page.getByRole("button", { name: "正在创建任务" })).toBeDisabled();
  await expect.poll(() => capturedRequirements).toEqual([
    "文章模块增加 draft/published 状态：后端 API 支持保存草稿，数据库记录状态，列表默认隐藏草稿，并补充测试。"
  ]);

  releaseCreateTask?.();
  await expect(page).toHaveURL(new RegExp(`/tasks/${taskId}/run$`));
});

test("home recovers when initial task and runtime probes fail before the API is ready", async ({ page }) => {
  const now = "2026-05-31T00:00:00.000Z";
  const recoveredTask = {
    id: "recovered-task-fixture",
    title: "首屏恢复后的任务",
    stage: "clarifying",
    createdAt: now,
    updatedAt: now,
    archivedAt: null
  };
  let taskListRequests = 0;
  let runtimeRequests = 0;

  await page.route("**/api/runtime/status", async (route) => {
    runtimeRequests += 1;
    if (runtimeRequests <= 2) {
      await route.fulfill({ status: 503, body: "runtime booting" });
      return;
    }
    await route.fulfill({ json: { mode: "full_runtime", missing: [] } });
  });
  await page.route("**/api/tasks**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname !== "/api/tasks") {
      await route.fallback();
      return;
    }
    if (request.method() === "GET") {
      taskListRequests += 1;
      if (taskListRequests <= 2) {
        await route.fulfill({ status: 503, body: "api booting" });
        return;
      }
      await route.fulfill({ json: { tasks: [recoveredTask], total: 1 } });
      return;
    }
    if (request.method() === "POST") {
      await route.fulfill({
        status: 201,
        json: {
          task: {
            id: taskId,
            title: "Recovered submit fixture",
            stage: "created",
            createdAt: now,
            updatedAt: now,
            archivedAt: null
          }
        }
      });
      return;
    }
    await route.fallback();
  });
  await page.route(`**/api/tasks/${taskId}/shell-target`, async (route) => {
    await route.fulfill({
      json: {
        schemaVersion: "vela.task_shell_target.v1",
        taskId,
        mode: "opencode_app",
        href: `/opencode-recovered?task=${taskId}`,
        runtimeStatus: "executing",
        sessionBound: true
      }
    });
  });

  await page.goto(appBaseUrl);

  await expect(page.getByText("首屏恢复后的任务")).toBeVisible();
  await expect(page.locator(".home-example-card")).toHaveCount(0);
  await page.getByRole("textbox", { name: "描述任务" }).fill("恢复后提交任务");
  await expect(page.getByRole("button", { name: "开始任务" })).toBeEnabled();
  await page.getByRole("button", { name: "开始任务" }).click();
  await expect(page).toHaveURL(new RegExp(`/opencode-recovered\\?task=${taskId}&vela_home_url=http%3A%2F%2F127\\.0\\.0\\.1%3A5173$`));
  expect(taskListRequests).toBeGreaterThan(1);
  expect(runtimeRequests).toBeGreaterThan(1);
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

test("mock acceptance harness clicks question, permission, and create PR through public UI", async ({ page }) => {
  const now = "2026-05-24T00:00:00.000Z";
  const autoTaskId = "auto-acceptance-fixture";
  let state: "question" | "permission" | "pr_ready" | "pr_created" = "question";
  const questionReplies: unknown[] = [];
  const permissionReplies: unknown[] = [];
  const prRequests: unknown[] = [];
  const observations: string[] = [];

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

  await page.route(`**/api/tasks/${autoTaskId}/snapshot`, async (route) => {
    const question =
      state === "question"
        ? {
            kind: "question",
            source: "opencode_runtime",
            question: {
              answerMode: "runtime_question",
              questionId: "que-auto-1",
              questions: [
                {
                  header: "下一步",
                  question: "计划已生成，下一步怎么处理？",
                  options: [
                    { label: "执行计划", description: "开始按当前计划实施改动。" },
                    { label: "请求高标准审查", description: "先让子代理审查。" }
                  ],
                  multiple: false,
                  custom: false
                }
              ]
            }
          }
        : null;
    const permission =
      state === "permission"
        ? {
            id: "perm-auto-1",
            title: "bash",
            command: "pnpm test",
            risk: "verification",
            patterns: ["pnpm test"]
          }
        : null;

    await route.fulfill({
      json: {
        task: {
          id: autoTaskId,
          title: "Auto acceptance fixture",
          stage: state === "pr_created" ? "pr_created" : "pr_ready",
          createdAt: now,
          updatedAt: now
        },
        artifacts: [],
        events: [],
        transcript: [],
        permissions: permission ? [permission] : [],
        blockingInteraction: question ?? (permission ? { kind: "permission", source: "opencode_runtime", permission } : null),
        controls: {
          canAcceptPlan: false,
          canRun: false,
          canStop: false,
          canVerify: false,
          canRetry: false,
          canCreatePr: state === "pr_ready"
        },
        pr: {
          status: state === "pr_created" ? "created" : state === "pr_ready" ? "ready" : "not_ready",
          url: state === "pr_created" ? "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/77" : null
        },
        diff: { files: ["frontend/src/routes/Article/Article.jsx"], unifiedDiff: "+status", source: "change_artifact" },
        logs: { lines: ["stage projected"] },
        runtime: {
          status: state === "pr_created" ? "completed" : "executing",
          worktree: { branch: "vela/auto-acceptance-fixture" },
          controls: { canSteer: true, canStop: false, canCreatePr: state === "pr_ready" }
        }
      }
    });
  });

  await page.route(`**/api/tasks/${autoTaskId}/stream?live=1`, async (route) => {
    await route.fulfill({ status: 200, contentType: "text/event-stream", body: ": auto acceptance fixture\n\n" });
  });
  await page.route(`**/api/tasks/${autoTaskId}/questions/que-auto-1/respond`, async (route) => {
    questionReplies.push(await route.request().postDataJSON());
    state = "permission";
    await route.fulfill({ status: 202, json: { accepted: true } });
  });
  await page.route(`**/api/tasks/${autoTaskId}/permissions/perm-auto-1/respond`, async (route) => {
    permissionReplies.push(await route.request().postDataJSON());
    state = "pr_ready";
    await route.fulfill({ status: 202, json: { accepted: true } });
  });
  await page.route(`**/api/tasks/${autoTaskId}/pr`, async (route) => {
    prRequests.push(await route.request().postDataJSON());
    state = "pr_created";
    await route.fulfill({
      json: {
        task: { id: autoTaskId, title: "Auto acceptance fixture", stage: "pr_created", createdAt: now, updatedAt: now },
        pr: { status: "created", url: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/77" }
      }
    });
  });

  const recorder = { push: (event: string) => observations.push(event) };
  await page.goto(`${appBaseUrl}/tasks/${autoTaskId}`);

  await expect(page.locator('[data-task-input-blocked="question"]')).toBeVisible();
  await expect(answerVisibleQuestionWithFirstOption(page, recorder)).resolves.toBe(true);
  await expect.poll(() => questionReplies).toEqual([{ questionId: "que-auto-1", answers: [["执行计划"]] }]);

  await expect(page.locator('[data-task-input-blocked="permission"]')).toBeVisible();
  await expect(approveVisiblePermissionOnce(page, recorder)).resolves.toBe(true);
  await expect.poll(() => permissionReplies).toEqual([{ permissionId: "perm-auto-1", reply: "once" }]);

  await expect(page.locator('[data-action="create-pr"]')).toBeVisible();
  await expect(createPrFromVisibleButton(page, recorder)).resolves.toBe(true);
  await expect.poll(() => prRequests.length).toBe(1);
  await expect(page.locator('[data-action="view-pr"]')).toBeVisible();
  await expect(page.locator('[data-action="create-pr"]')).toHaveCount(0);
  expect(observations).toEqual(
    expect.arrayContaining(["question_first_option_clicked", "question_answer_clicked", "permission_allow_once_clicked", "create_pr_clicked", "view_pr_visible"])
  );
});

test("live harness answers OpenCode Shell native question dock", async ({ page }) => {
  const observations: string[] = [];
  await page.setContent(`
    <main>
      <div data-component="session-prompt-dock">
        <section data-component="dock-prompt" data-kind="question">
          <div data-slot="question-options">
            <button type="button" data-slot="question-option" data-picked="false" role="radio" aria-checked="false">
              <span data-slot="option-label">执行计划</span>
              <span data-slot="option-description">开始按当前计划实施改动。</span>
            </button>
            <button type="button" data-slot="question-option" data-picked="false" role="radio" aria-checked="false">
              <span data-slot="option-label">请求高标准审查</span>
              <span data-slot="option-description">先让子代理审查。</span>
            </button>
          </div>
          <div data-slot="question-footer-actions">
            <button type="button">Submit</button>
          </div>
        </section>
      </div>
    </main>
    <script>
      window.__submitted = false;
      for (const option of document.querySelectorAll('[data-slot="question-option"]')) {
        option.addEventListener("click", () => {
          for (const item of document.querySelectorAll('[data-slot="question-option"]')) {
            item.setAttribute("aria-checked", "false");
            item.setAttribute("data-picked", "false");
          }
          option.setAttribute("aria-checked", "true");
          option.setAttribute("data-picked", "true");
        });
      }
      document.querySelector('[data-slot="question-footer-actions"] button').addEventListener("click", () => {
        window.__submitted = true;
        document.querySelector('[data-component="session-prompt-dock"]').remove();
      });
    </script>
  `);

  const recorder = { push: (event: string) => observations.push(event) };
  await expect(answerVisibleQuestionWithFirstOption(page, recorder)).resolves.toBe(true);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __submitted?: boolean }).__submitted)).toBe(true);
  await expect(page.locator('[data-slot="question-option"][data-picked="true"]')).toHaveCount(0);
  expect(observations).toEqual(expect.arrayContaining(["opencode_question_first_option_clicked", "opencode_question_submitted"]));
});

test("live harness approves OpenCode Shell native permission dock once", async ({ page }) => {
  const observations: string[] = [];
  await page.setContent(`
    <main>
      <div data-component="session-prompt-dock">
        <section data-component="dock-prompt" data-kind="permission">
          <div data-slot="permission-body">
            <div data-slot="permission-header">
              <div data-slot="permission-row" data-variant="header">
                <span data-slot="permission-header-title">Permission required</span>
              </div>
            </div>
            <div data-slot="permission-content">Run shell commands</div>
          </div>
          <div data-slot="permission-footer">
            <div data-slot="permission-footer-actions">
              <button type="button">Deny</button>
              <button type="button">Allow always</button>
              <button type="button" id="allow-once">Allow once</button>
            </div>
          </div>
        </section>
      </div>
    </main>
    <script>
      window.__allowedOnce = false;
      document.querySelector("#allow-once").addEventListener("click", () => {
        window.__allowedOnce = true;
        document.querySelector('[data-component="session-prompt-dock"]').remove();
      });
    </script>
  `);

  const recorder = { push: (event: string) => observations.push(event) };
  await expect(approveVisiblePermissionOnce(page, recorder)).resolves.toBe(true);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __allowedOnce?: boolean }).__allowedOnce)).toBe(true);
  expect(observations).toEqual(expect.arrayContaining(["opencode_permission_allow_once_clicked"]));
});

test("live harness submits the prefilled Vela OpenCode composer", async ({ page }) => {
  const observations: string[] = [];
  await page.setContent(`
    <main>
      <form>
        <div data-component="prompt-input" role="textbox" contenteditable="true">vela: Article 增加 status 枚举</div>
        <button type="submit" data-action="prompt-submit">发送</button>
      </form>
    </main>
    <script>
      window.__submitted = false;
      const editor = document.querySelector('[data-component="prompt-input"]');
      document.querySelector("form").addEventListener("submit", (event) => {
        event.preventDefault();
        window.__submitted = true;
        editor.textContent = "";
      });
      editor.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          document.querySelector("form").requestSubmit();
        }
      });
    </script>
  `);

  const recorder = { push: (event: string) => observations.push(event) };
  await expect(submitPrefilledOpenCodePrompt(page, recorder)).resolves.toBe(true);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __submitted?: boolean }).__submitted)).toBe(true);
  expect(observations).toEqual(expect.arrayContaining(["opencode_prefilled_prompt_enter_pressed", "opencode_prefilled_prompt_submitted"]));
});

test("live harness defers Vela plan decision questions until plan-ready mode", async ({ page }) => {
  const observations: string[] = [];
  await page.setContent(`
    <main>
      <div data-component="session-prompt-dock">
        <section data-component="dock-prompt" data-kind="question">
          <div data-slot="question-options">
            <button type="button" data-slot="question-option" data-picked="false" role="radio" aria-checked="false">
              <span data-slot="option-label">执行计划</span>
              <span data-slot="option-description">开始按当前计划实施改动。</span>
            </button>
            <button type="button" data-slot="question-option" data-picked="false" role="radio" aria-checked="false">
              <span data-slot="option-label">请求高标准审查</span>
              <span data-slot="option-description">先让子代理审查。</span>
            </button>
            <button type="button" data-slot="question-option" data-picked="false" role="radio" aria-checked="false">
              <span data-slot="option-label">修改计划</span>
              <span data-slot="option-description">继续补充或调整当前计划。</span>
            </button>
          </div>
          <div data-slot="question-footer-actions">
            <button type="button">Submit</button>
          </div>
        </section>
      </div>
    </main>
    <script>
      window.__submitted = false;
      for (const option of document.querySelectorAll('[data-slot="question-option"]')) {
        option.addEventListener("click", () => {
          option.setAttribute("data-picked", "true");
        });
      }
      document.querySelector('[data-slot="question-footer-actions"] button').addEventListener("click", () => {
        window.__submitted = true;
        document.querySelector('[data-component="session-prompt-dock"]').remove();
      });
    </script>
  `);

  const recorder = { push: (event: string) => observations.push(event) };
  await expect(answerVisibleQuestionWithFirstOption(page, recorder, "clarifying")).resolves.toBe(false);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __submitted?: boolean }).__submitted)).toBe(false);
  await expect(page.locator('[data-slot="question-option"][data-picked="true"]')).toHaveCount(0);
  expect(observations).toEqual(expect.arrayContaining(["opencode_question_dock_detected", "vela_plan_question_deferred"]));
});

test("historical task without runtime binding automatically relaunches as a runtime task", async ({ page }) => {
  const now = "2026-05-24T00:00:00.000Z";
  const historicalTaskId = "historical-without-runtime";
  const relaunchedTaskId = "runtime-relaunch-fixture";
  const capturedRequirements: string[] = [];
  let shellTargetRequests = 0;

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

  await page.route(`**/api/tasks/${relaunchedTaskId}/shell-target`, async (route) => {
    shellTargetRequests += 1;
    await route.fulfill({
      json: {
        schemaVersion: "vela.task_shell_target.v1",
        taskId: relaunchedTaskId,
        mode: "opencode_app",
        href: `/runtime-relaunch-opencode?task=${relaunchedTaskId}`,
        runtimeStatus: shellTargetRequests === 1 ? "ready" : "executing",
        sessionBound: shellTargetRequests > 1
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
  await expect(page).toHaveURL(
    new RegExp(`/runtime-relaunch-opencode\\?task=${relaunchedTaskId}&vela_home_url=http%3A%2F%2F127\\.0\\.0\\.1%3A5173$`)
  );
  expect(capturedRequirements).toEqual(["文章详情页新增字数统计，并展示预计阅读时间。"]);
});
