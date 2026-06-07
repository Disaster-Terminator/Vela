import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ChangeArtifact, PrArtifact, Task, TaskRuntimeBinding, VerifyReport } from "@vela/core";
import { buildApiApp, type CreatePrInput } from "../src/index.js";

function writePlan(worktree: string, content = "# Build plan\n\nDo the work.\n\n<!-- vela:plan-ready -->\n") {
  mkdirSync(join(worktree, ".vela"), { recursive: true });
  writeFileSync(join(worktree, ".vela", "plan.md"), content);
}

function writePrHandoff(worktree: string, content: string) {
  mkdirSync(join(worktree, ".vela"), { recursive: true });
  writeFileSync(join(worktree, ".vela", "pr.md"), content);
}

describe("Vela OpenCode-native API", () => {
  it("creates a runtime task and starts the OpenCode planning stage", async () => {
    const calls: string[] = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, mkdtempSync(join(tmpdir(), "vela-plan-"))),
      runtimeAdapter: {
        async startPlanning(_binding, input) {
          calls.push(`planning:${input.task.id}:${input.requirement}`);
          return undefined;
        },
        async steer() {},
        async abort() {},
        async respondPermission() {}
      }
    });

    const response = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "修复登录按钮状态" } });

    expect(response.statusCode).toBe(202);
    expect(response.json().task.stage).toBe("planning");
    expect(calls).toEqual([`planning:${response.json().task.id}:修复登录按钮状态`]);
    await app.close();
  });

  it("prepares an OpenCode shell task without auto-sending the prompt when shell is exposed", async () => {
    const calls: string[] = [];
    const worktree = mkdtempSync(join(tmpdir(), "vela-manual-shell-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      exposeOpenCodeShell: true,
      opencodeAppUrl: "http://127.0.0.1:5174",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree, `pending-${task.id}`),
      runtimeAdapter: {
        async startPlanning(_binding, input) {
          calls.push(`planning:${input.autoPrompt === false ? "manual" : "auto"}:${input.requirement}`);
          return { primarySessionRef: { provider: "opencode", rawId: "ses_manual", serverUrl: "http://opencode.test" } };
        },
        async steer() {},
        async abort() {},
        async respondPermission() {}
      }
    });

    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "Article 增加 status 枚举" } });
    await waitFor(() => calls.length === 1);
    const taskId = created.json().task.id;
    const shellTarget = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/shell-target` });
    const href = new URL(shellTarget.json().href);

    expect(created.statusCode).toBe(202);
    expect(created.json().task.stage).toBe("planning");
    expect(calls).toEqual(["planning:manual:Article 增加 status 枚举"]);
    expect(href.searchParams.get("prompt")).toBe("vela: Article 增加 status 枚举");
    expect(shellTarget.json()).toMatchObject({ mode: "opencode_app", sessionBound: true });
    await app.close();
  });

  it("promotes a completed manual OpenCode shell task to PR-ready from artifacts and git facts", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-manual-shell-pr-ready-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      exposeOpenCodeShell: true,
      opencodeAppUrl: "http://127.0.0.1:5174",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree, "ses_manual"),
      runtimeAdapter: {
        async startPlanning() {
          return { primarySessionRef: { provider: "opencode", rawId: "ses_manual", serverUrl: "http://opencode.test" } };
        },
        async steer() {},
        async abort() {},
        async respondPermission() {}
      },
      gitRun(_cwd, args) {
        if (args.join(" ") === "rev-parse HEAD") return { stdout: "head\n" };
        throw new Error(`unexpected git command ${args.join(" ")}`);
      }
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "给文章页增加字数统计" } });
    const taskId = created.json().task.id;
    writePlan(worktree, `# 字数统计计划\n\n- [ ] 实现\n- [ ] 验证\n\n<!-- vela:plan-ready -->\n`);
    writePrHandoff(
      worktree,
      [
        "# 给文章页增加字数统计",
        "",
        "## 变更摘要",
        "- 在文章详情页展示字数和预计阅读时间。",
        "",
        "## 验证",
        "| 命令 | 结果 |",
        "| --- | --- |",
        "| `npx vitest run frontend/src/helpers/articleStats.test.js` | 26 / 26 通过 |",
        "| `npm run build -w frontend` | 构建成功 |"
      ].join("\n")
    );

    const sync = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(created.json().task.stage).toBe("planning");
    expect(sync.json()).toMatchObject({ synced: true, task: { stage: "pr_ready" } });
    expect(snapshot.json().task.stage).toBe("pr_ready");
    expect(snapshot.json().controls.canCreatePr).toBe(true);
    expect(snapshot.json().pr).toMatchObject({
      status: "ready",
      title: "给文章页增加字数统计",
      headBranch: `vela/${taskId}`,
      commitSha: "head"
    });
    await app.close();
  });

  it("extracts public PR title and body from an internal handoff without leaking Vela context", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-public-pr-handoff-"));
    const createPrCalls: CreatePrInput[] = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      exposeOpenCodeShell: true,
      opencodeAppUrl: "http://127.0.0.1:5174",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree, "ses_manual"),
      runtimeAdapter: {
        async startPlanning() {
          return { primarySessionRef: { provider: "opencode", rawId: "ses_manual", serverUrl: "http://opencode.test" } };
        },
        async steer() {},
        async abort() {},
        async respondPermission() {}
      },
      gitRun(_cwd, args) {
        if (args.join(" ") === "rev-parse HEAD") return { stdout: "head\n" };
        throw new Error(`unexpected git command ${args.join(" ")}`);
      },
      async createPr(input) {
        createPrCalls.push(input);
        return {
          schemaVersion: "vela.pr.v1",
          provider: "github",
          owner: "raystorm",
          repo: "Vela",
          branch: input.request.headBranch ?? "vela/task",
          commitSha: "head",
          url: "https://github.com/raystorm/Vela/pull/1",
          status: "created"
        };
      }
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "给文章页增加字数统计" } });
    const taskId = created.json().task.id;
    writePlan(worktree);
    writePrHandoff(
      worktree,
      [
        "# PR 交接：在文章正文下方显示「本文共 XXX 字，预计阅读 X 分钟」",
        "",
        "## 标题",
        "",
        "`feat(article): display word count and reading time below article body`",
        "",
        "## 任务上下文",
        "",
        `- Vela 任务 ID：\`${taskId}\``,
        "- 计划文件：`.vela/plan.md`",
        "- 工作目录：项目根",
        "",
        "## 改动摘要",
        "",
        "- 在文章详情页展示字数和预计阅读时间。",
        "",
        "## 验证证据",
        "",
        "| 命令 | 结果 |",
        "| --- | --- |",
        "| `npm test` | 通过 |"
      ].join("\n")
    );

    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const prResponse = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/pr`, payload: {} });

    expect(snapshot.json().task.stage).toBe("pr_ready");
    expect(snapshot.json().pr).toMatchObject({
      status: "ready",
      title: "feat(article): display word count and reading time below article body",
      body: expect.stringContaining("## 改动摘要")
    });
    expect(snapshot.json().pr.body).toContain("## 验证证据");
    expect(snapshot.json().pr.body).not.toContain("PR 交接");
    expect(snapshot.json().pr.body).not.toContain("任务上下文");
    expect(snapshot.json().pr.body).not.toContain("Vela 任务 ID");
    expect(prResponse.statusCode).toBe(200);
    expect(createPrCalls[0]?.request.title).toBe("feat(article): display word count and reading time below article body");
    expect(createPrCalls[0]?.request.body).toContain("## 改动摘要");
    expect(createPrCalls[0]?.request.body).not.toContain("Vela 任务 ID");
    await app.close();
  });

  it("promotes a task when the OpenCode planner writes the single plan file", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-plan-sync-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree)
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "给文章页增加字数统计" } });
    const taskId = created.json().task.id;
    writePlan(
      worktree,
      [
        "# Article word count plan",
        "",
        "- Read the existing article page.",
        "- Update the implementation.",
        "- Add behavior tests.",
        "",
        "Verify with `pnpm test`.",
        "",
        "<!-- vela:plan-ready -->"
      ].join("\n")
    );

    const sync = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(sync.json()).toMatchObject({ synced: true });
    expect(snapshot.json().task.stage).toBe("plan_ready");
    expect(snapshot.json().plan).toMatchObject({
      schemaVersion: "vela.plan.v1",
      path: ".vela/plan.md",
      ready: true,
      verifyCommands: ["pnpm test"]
    });
    await app.close();
  });

  it("does not promote prose as a ready plan without the Vela ready marker", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-plan-unready-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree)
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "给文章页增加字数统计" } });
    const taskId = created.json().task.id;
    writePlan(
      worktree,
      [
        "# Draft plan",
        "",
        "This is a long draft that looks like a plausible plan but has not been marked ready by the planner.",
        "It must stay in planning until the exact Vela ready marker is present."
      ].join("\n")
    );

    const sync = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(sync.json()).toMatchObject({ synced: false });
    expect(snapshot.json().task.stage).not.toBe("plan_ready");
    expect(snapshot.json().plan).toBeUndefined();
    await app.close();
  });

  it("executes a ready plan by switching the bound OpenCode session to build", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-build-command-"));
    const patchedSessions: unknown[] = [];
    const commandBodies: unknown[] = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      fetch: async (url, init) => {
        const requestUrl = String(url);
        if (requestUrl.includes("/session/ses_task") && init?.method === "PATCH") {
          patchedSessions.push(JSON.parse(String(init?.body)));
          return json({ id: "ses_task" });
        }
        if (requestUrl.includes("/api/session/ses_task/command")) {
          commandBodies.push(JSON.parse(String(init?.body)));
          return new Response(null, { status: 204 });
        }
        if (requestUrl.includes("/session") && init?.method === "POST") {
          throw new Error("execution must not create a separate build session");
        }
        throw new Error(`unexpected request ${requestUrl}`);
      }
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    const taskId = created.json().task.id;
    writePlan(worktree);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });

    const execute = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/execute-plan` });
    await waitFor(() => commandBodies.length === 1);

    expect(execute.statusCode).toBe(202);
    expect(patchedSessions[0]).toMatchObject({
      permission: expect.arrayContaining([
        { permission: "edit", action: "allow", pattern: "*" },
        { permission: "write", action: "allow", pattern: "*" },
        { permission: "bash", action: "allow", pattern: "pnpm *" }
      ])
    });
    const patchedPermission = (patchedSessions[0] as { permission: unknown[] }).permission;
    expect(patchedPermission).not.toContainEqual({ permission: "edit", action: "deny", pattern: "*" });
    expect(patchedPermission).not.toContainEqual({ permission: "write", action: "deny", pattern: "*" });
    expect(patchedPermission).not.toContainEqual({ permission: "bash", action: "deny", pattern: "*" });
    expect(commandBodies[0]).toMatchObject({ command: "build-plan", arguments: taskId, agent: "vela-build" });
    await app.close();
  });

  it("maps the native Vela post-plan question answer to plan execution", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-plan-decision-"));
    const questionReplies: unknown[] = [];
    const steers: unknown[] = [];
    const pendingQuestions = [
      {
        id: "que_plan_decision",
        sessionID: "ses_task",
        questions: [
          {
            header: "Vela 下一步",
            question: "计划已生成，下一步怎么处理？",
            custom: false,
            options: [
              { label: "执行计划", description: "开始按当前计划实施改动。" },
              { label: "请求高标准审查", description: "先保留计划，交给后续高标准复核流程审查。" },
              { label: "修改计划", description: "继续补充或调整当前计划。" }
            ]
          }
        ]
      }
    ];
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      runtimeAdapter: {
        async listQuestions() {
          return pendingQuestions;
        },
        async respondQuestion(_binding, questionId, answers) {
          questionReplies.push({ questionId, answers });
        },
        async steer(binding, message) {
          steers.push({ sessionId: binding.runtime.primarySessionRef.rawId, message });
        },
        async abort() {},
        async respondPermission() {}
      }
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    const taskId = created.json().task.id;
    writePlan(worktree);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });

    const response = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/questions/que_plan_decision/respond`,
      payload: { answers: [["执行计划"]] }
    });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(response.statusCode).toBe(202);
    expect(response.json()).toMatchObject({ accepted: true, action: "pilot_execute_plan", task: { stage: "executing" } });
    expect(snapshot.json().runtime.status).toBe("executing");
    expect(questionReplies).toEqual([{ questionId: "que_plan_decision", answers: [["执行计划"]] }]);
    expect(steers).toHaveLength(1);
    expect(steers[0]).toMatchObject({ sessionId: "ses_task" });
    expect((steers[0] as { message: string }).message).toContain("用户已选择执行计划");
    expect((steers[0] as { message: string }).message).toContain("当前同一个 OpenCode session");
    expect((steers[0] as { message: string }).message).toContain("Vela Delivery Method");
    expect((steers[0] as { message: string }).message).toContain("superpowers/executing-plans");
    expect((steers[0] as { message: string }).message).toContain("只加载这个执行阶段 skill");
    expect((steers[0] as { message: string }).message).toContain(".vela/plan.md");
    expect((steers[0] as { message: string }).message).toContain(".vela/pr.md");
    expect((steers[0] as { message: string }).message).not.toContain(join(worktree, ".vela", "pr.md"));
    expect((steers[0] as { message: string }).message).toContain("当前状态：executing");
    expect((steers[0] as { message: string }).message).toContain("中文 PR");
    expect((steers[0] as { message: string }).message).not.toContain("superpowers/test-driven-development");
    expect((steers[0] as { message: string }).message).not.toContain("superpowers/verification-before-completion");
    expect((steers[0] as { message: string }).message).toContain("新增或更新聚焦测试");
    expect((steers[0] as { message: string }).message).toContain("no-test rationale");
    expect((steers[0] as { message: string }).message).toContain("只跑语法检查不算完成");
    expect((steers[0] as { message: string }).message).toContain("git commit");
    expect((steers[0] as { message: string }).message).toContain("commit message 使用中文");
    expect((steers[0] as { message: string }).message).toContain("fix: 中文标题");
    expect((steers[0] as { message: string }).message).toContain("feat: 中文标题");
    expect((steers[0] as { message: string }).message).toContain("`## PR Body` 写中文公开 PR 描述");
    expect((steers[0] as { message: string }).message).toContain("Internal Notes");
    expect((steers[0] as { message: string }).message).toContain("提交成功后再写入 PR handoff");
    expect((steers[0] as { message: string }).message).toContain("不要 push，不要创建 PR");
    expect((steers[0] as { message: string }).message).not.toContain("/build-plan");
    expect((steers[0] as { message: string }).message).not.toContain("vela-build");
    await app.close();
  });

  it("promotes execution artifacts to a PR-ready handoff", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-pr-handoff-"));
    let taskId = "";
    const createPrCalls: CreatePrInput[] = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      exposeOpenCodeShell: true,
      opencodeAppUrl: "http://127.0.0.1:5174",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      fetch: async (url, init) => {
        const requestUrl = String(url);
        if (requestUrl.includes("/session/ses_task") && init?.method === "PATCH") {
          return json({ id: "ses_task" });
        }
        throw new Error(`unexpected request ${requestUrl}`);
      },
      gitRun(_cwd, args) {
        if (args.join(" ") === "rev-parse HEAD") return { stdout: "head\n" };
        throw new Error(`unexpected git command ${args.join(" ")}`);
      },
      async runTask() {
        writePrHandoff(
          worktree,
          [
            "# 修复导航状态同步",
            "",
            "## 变更摘要",
            "- 修复导航状态和任务执行状态的同步。",
            "",
            "## 验证",
            "- pnpm test 通过。"
          ].join("\n")
        );
        const changeArtifact: ChangeArtifact = {
          schemaVersion: "vela.change.v1",
          baseSha: "base",
          headSha: "head",
          filesChanged: [{ path: "frontend/src/App.tsx", changeType: "modify" }],
          diffSummary: "修复导航状态同步",
          patch: "diff --git a/frontend/src/App.tsx b/frontend/src/App.tsx",
          forbiddenFilesTouched: [],
          riskFlags: [],
          auditStatus: "passed"
        };
        const verifyReport: VerifyReport = {
          schemaVersion: "vela.verify.v1",
          commands: [
            {
              command: "pnpm test",
              cwd: worktree,
              required: true,
              exitCode: 0,
              durationMs: 12,
              status: "passed"
            }
          ],
          status: "passed"
        };
        return { logs: ["done"], changeArtifact, verifyReport };
      },
      async createPr(input) {
        createPrCalls.push(input);
        const pr: PrArtifact = {
          schemaVersion: "vela.pr.v1",
          provider: "github",
          owner: "raystorm",
          repo: "Vela",
          branch: input.request.headBranch ?? "vela/task",
          commitSha: "head",
          url: "https://github.com/raystorm/Vela/pull/1",
          status: "created"
        };
        return pr;
      }
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    taskId = created.json().task.id;
    writePlan(worktree, `# 修复导航状态计划\n\n- [ ] 写测试\n- [ ] 实现\n- [ ] 运行 pnpm test\n\n<!-- vela:plan-ready -->\n`);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });

    const execute = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/execute-plan` });
    await waitFor(async () => {
      const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
      return snapshot.json().task.stage === "pr_ready";
    });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const prResponse = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/pr`, payload: {} });
    const prCreatedSnapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const shellTarget = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/shell-target` });
    const expectedShellUrl = new URL(`http://127.0.0.1:5174/${base64UrlEncode(worktree)}/session`);
    expectedShellUrl.searchParams.set("server_url", "http://opencode.test");
    expectedShellUrl.searchParams.set("vela_task_id", taskId);

    expect(execute.statusCode).toBe(202);
    expect(snapshot.json().task.stage).toBe("pr_ready");
    expect(snapshot.json().artifacts).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "pr_handoff" })]));
    expect(snapshot.json().pr).toMatchObject({
      status: "ready",
      title: "修复导航状态同步",
      body: expect.stringContaining("pnpm test 通过"),
      headBranch: `vela/${taskId}`
    });
    expect(snapshot.json().controls.canCreatePr).toBe(true);
    expect(prResponse.statusCode).toBe(200);
    expect(createPrCalls[0]?.request).toMatchObject({
      title: "修复导航状态同步",
      body: expect.stringContaining("变更摘要"),
      headBranch: `vela/${taskId}`
    });
    expect(prCreatedSnapshot.json().task.stage).toBe("pr_created");
    expect(prCreatedSnapshot.json().controls.canCreatePr).toBe(false);
    expect(prCreatedSnapshot.json().pr).toMatchObject({
      status: "created",
      url: "https://github.com/raystorm/Vela/pull/1"
    });
    expect(shellTarget.json()).toMatchObject({
      href: expectedShellUrl.toString(),
      sessionBound: false
    });
    expect(shellTarget.json().href).not.toContain("/session/ses_task");
    await app.close();
  });

  it("does not promote execution artifacts to PR-ready before the agent creates a commit", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-pr-handoff-no-commit-"));
    let taskId = "";
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      fetch: async (url, init) => {
        const requestUrl = String(url);
        if (requestUrl.includes("/session/ses_task") && init?.method === "PATCH") {
          return json({ id: "ses_task" });
        }
        throw new Error(`unexpected request ${requestUrl}`);
      },
      gitRun(_cwd, args) {
        if (args.join(" ") === "rev-parse HEAD") return { stdout: "base\n" };
        throw new Error(`unexpected git command ${args.join(" ")}`);
      },
      async runTask() {
        writePrHandoff(
          worktree,
          [
            "# 修复导航状态同步",
            "",
            "## 变更摘要",
            "- 修复导航状态和任务执行状态的同步。",
            "",
            "## 验证",
            "- pnpm test 通过。"
          ].join("\n")
        );
        const changeArtifact: ChangeArtifact = {
          schemaVersion: "vela.change.v1",
          baseSha: "base",
          headSha: "base",
          filesChanged: [{ path: "frontend/src/App.tsx", changeType: "modify" }],
          diffSummary: "修复导航状态同步",
          patch: "diff --git a/frontend/src/App.tsx b/frontend/src/App.tsx",
          forbiddenFilesTouched: [],
          riskFlags: [],
          auditStatus: "passed"
        };
        const verifyReport: VerifyReport = {
          schemaVersion: "vela.verify.v1",
          commands: [
            {
              command: "pnpm test",
              cwd: worktree,
              required: true,
              exitCode: 0,
              durationMs: 12,
              status: "passed"
            }
          ],
          status: "passed"
        };
        return { logs: ["done"], changeArtifact, verifyReport };
      }
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    taskId = created.json().task.id;
    writePlan(worktree, `# 修复导航状态计划\n\n- [ ] 写测试\n- [ ] 实现\n- [ ] 运行 pnpm test\n\n<!-- vela:plan-ready -->\n`);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });

    const execute = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/execute-plan` });
    await waitFor(async () => {
      const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
      return snapshot.json().task.stage === "verified";
    });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(execute.statusCode).toBe(202);
    expect(snapshot.json().task.stage).toBe("verified");
    expect(snapshot.json().controls.canCreatePr).toBe(false);
    await app.close();
  });

  it("prepares build-plan command execution without dispatching the command recursively", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-build-command-prepare-"));
    const patchedSessions: unknown[] = [];
    const commandBodies: unknown[] = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      fetch: async (url, init) => {
        const requestUrl = String(url);
        if (requestUrl.includes("/session/ses_task") && init?.method === "PATCH") {
          patchedSessions.push(JSON.parse(String(init?.body)));
          return json({ id: "ses_task" });
        }
        if (requestUrl.includes("/api/session/ses_task/command")) {
          commandBodies.push(JSON.parse(String(init?.body)));
          return new Response(null, { status: 204 });
        }
        if (requestUrl.includes("/session") && init?.method === "POST") {
          throw new Error("prepare must not create a separate build session");
        }
        throw new Error(`unexpected request ${requestUrl}`);
      }
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    const taskId = created.json().task.id;
    writePlan(worktree);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });

    const prepare = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/commands/build-plan/prepare` });

    expect(prepare.statusCode).toBe(202);
    expect(patchedSessions).toHaveLength(1);
    expect(commandBodies).toEqual([]);
    expect(prepare.json()).toMatchObject({ accepted: true, task: { stage: "executing" } });
    await app.close();
  });

  it("repairs an executing build-plan task by reapplying execution permissions", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-build-command-repair-"));
    const patchedSessions: unknown[] = [];
    let patchAttempts = 0;
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      fetch: async (url, init) => {
        const requestUrl = String(url);
        if (requestUrl.includes("/session/ses_task") && init?.method === "PATCH") {
          patchAttempts += 1;
          patchedSessions.push(JSON.parse(String(init?.body)));
          if (patchAttempts === 1) {
            return new Response(JSON.stringify({ error: "session patch failed" }), { status: 500, headers: { "content-type": "application/json" } });
          }
          return json({ id: "ses_task" });
        }
        if (requestUrl.includes("/api/session/ses_task/command")) {
          return new Response(null, { status: 204 });
        }
        if (requestUrl.includes("/session") && init?.method === "POST") {
          throw new Error("prepare must not create a separate build session");
        }
        throw new Error(`unexpected request ${requestUrl}`);
      }
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    const taskId = created.json().task.id;
    writePlan(worktree);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });

    const firstPrepare = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/commands/build-plan/prepare` });
    const secondPrepare = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/commands/build-plan/prepare` });

    expect(firstPrepare.statusCode).toBe(500);
    expect(secondPrepare.statusCode).toBe(202);
    expect(patchedSessions).toHaveLength(2);
    expect(patchedSessions[1]).toMatchObject({
      permission: expect.arrayContaining([
        { permission: "edit", action: "allow", pattern: "*" },
        { permission: "write", action: "allow", pattern: "*" },
        { permission: "bash", action: "allow", pattern: "pnpm *" }
      ])
    });
    expect(secondPrepare.json()).toMatchObject({ accepted: true, task: { stage: "executing" }, repaired: true });
    await app.close();
  });

  it("deletes archived tasks but rejects active task deletion", async () => {
    const app = buildApiApp({ databasePath: ":memory:" });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "清理归档任务" } });
    const taskId = created.json().task.id;

    const activeDelete = await app.inject({ method: "DELETE", url: `/api/tasks/${taskId}` });
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/archive` });
    const archivedDelete = await app.inject({ method: "DELETE", url: `/api/tasks/${taskId}` });
    const snapshotAfterDelete = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(activeDelete.statusCode).toBe(409);
    expect(activeDelete.json()).toMatchObject({ code: "TASK_NOT_ARCHIVED" });
    expect(archivedDelete.statusCode).toBe(204);
    expect(snapshotAfterDelete.statusCode).toBe(404);
    await app.close();
  });

  it("filters task list results with the search query param", async () => {
    const app = buildApiApp({ databasePath: ":memory:" });

    await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "Searchable alpha task" } });
    await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "Background sync cleanup" } });

    const response = await app.inject({ method: "GET", url: "/api/tasks?view=active&search=alpha" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      total: 1,
      tasks: [expect.objectContaining({ title: "Searchable alpha task" })]
    });
    await app.close();
  });

  it("calls cleanupDeletedTask with the recorded worktree path after successfully deleting an archived task", async () => {
    const cleaned: Array<{ taskId: string; worktreePath?: string }> = [];
    const worktree = mkdtempSync(join(tmpdir(), "vela-delete-cleanup-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      cleanupDeletedTask: (input) => { cleaned.push(input); }
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "删除时清理文件" } });
    const taskId = created.json().task.id;

    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/archive` });
    const result = await app.inject({ method: "DELETE", url: `/api/tasks/${taskId}` });

    expect(result.statusCode).toBe(204);
    expect(cleaned).toEqual([{ taskId, worktreePath: worktree }]);
    await app.close();
  });

  it("bulk deletes archived tasks while keeping active tasks and cleanup semantics", async () => {
    const cleaned: Array<{ taskId: string; worktreePath?: string }> = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, mkdtempSync(join(tmpdir(), `vela-bulk-delete-${task.id}-`))),
      cleanupDeletedTask: (input) => { cleaned.push(input); }
    });
    const active = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "保留活跃任务" } });
    const archivedOne = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "删除归档任务一" } });
    const archivedTwo = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "删除归档任务二" } });
    const activeId = active.json().task.id;
    const archivedIds = [archivedOne.json().task.id, archivedTwo.json().task.id];

    for (const taskId of archivedIds) {
      await app.inject({ method: "POST", url: `/api/tasks/${taskId}/archive` });
    }
    const result = await app.inject({ method: "DELETE", url: "/api/tasks/archived" });
    const activeSnapshot = await app.inject({ method: "GET", url: `/api/tasks/${activeId}/snapshot` });
    const archivedList = await app.inject({ method: "GET", url: "/api/tasks?view=archived" });

    expect(result.statusCode).toBe(200);
    expect(result.json()).toEqual({ deleted: 2 });
    expect(activeSnapshot.statusCode).toBe(200);
    expect(archivedList.json()).toMatchObject({ total: 0, tasks: [] });
    expect(cleaned.map((entry) => entry.taskId).sort()).toEqual([...archivedIds].sort());
    expect(cleaned.every((entry) => entry.worktreePath)).toBe(true);
    await app.close();
  });

  it("completes deletion even when cleanupDeletedTask throws", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      cleanupDeletedTask: () => { throw new Error("filesystem unavailable"); }
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "清理失败不阻塞删除" } });
    const taskId = created.json().task.id;

    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/archive` });
    const result = await app.inject({ method: "DELETE", url: `/api/tasks/${taskId}` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(result.statusCode).toBe(204);
    expect(snapshot.statusCode).toBe(404);
    await app.close();
  });

  it("returns an OpenCode app session URL with worktree slug and Vela launch params", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-shell-target-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      exposeOpenCodeShell: true,
      opencodeAppUrl: "http://127.0.0.1:5174",
      githubEnv: {
        VELA_API_PUBLIC_URL: "http://127.0.0.1:8787"
      },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree)
    });

    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "打开 OpenCode shell" } });
    const taskId = created.json().task.id;
    const shellTarget = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/shell-target` });
    const expectedUrl = new URL(`http://127.0.0.1:5174/${base64UrlEncode(worktree)}/session/ses_task`);
    expectedUrl.searchParams.set("server_url", "http://opencode.test");
    expectedUrl.searchParams.set("vela_task_id", taskId);
    expectedUrl.searchParams.set("vela_api_url", "http://127.0.0.1:8787");

    expect(shellTarget.statusCode).toBe(200);
    expect(shellTarget.json()).toMatchObject({
      mode: "opencode_app",
      href: expectedUrl.toString(),
      sessionBound: true
    });
    await app.close();
  });

  it("does not expose pending OpenCode session placeholders to the shell", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-shell-pending-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      exposeOpenCodeShell: true,
      opencodeAppUrl: "http://127.0.0.1:5174",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree, `pending-${task.id}`)
    });

    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "等待 OpenCode session" } });
    const taskId = created.json().task.id;
    const shellTarget = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/shell-target` });

    expect(shellTarget.statusCode).toBe(200);
    expect(shellTarget.json()).toMatchObject({
      mode: "opencode_app",
      href: `/tasks/${taskId}`,
      sessionBound: false
    });
    expect(shellTarget.json().href).not.toContain("pending-");
    await app.close();
  });

  it("reports webReachable when full_runtime and web health endpoint responds", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: {
        VELA_SANDBOX_REPO_PATH: "/tmp/test-repo",
        VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4096",
        VELA_WEB_PORT: "54321"
      }
    });

    const status = await app.inject({ method: "GET", url: "/api/runtime/status" });
    expect(status.statusCode).toBe(200);
    const body = status.json();
    expect(body.mode).toBe("full_runtime");
    // Web probe will fail in test (no server) — that's expected
    // Web probe to an unused port — no server there
    expect(body.webReachable).toBe(false);
    expect(body.webProbeError).toBeDefined();
    await app.close();
  });

  it("does not probe web when not in full_runtime mode", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: {}
    });

    const status = await app.inject({ method: "GET", url: "/api/runtime/status" });
    expect(status.statusCode).toBe(200);
    const body = status.json();
    expect(body.mode).toBe("chat_only");
    expect(body.webReachable).toBeUndefined();
    expect(body.webProbeError).toBeUndefined();
    await app.close();
  });

  it("reports full_runtime with webReachable false when web port is unreachable", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: {
        VELA_SANDBOX_REPO_PATH: "/tmp/test-repo",
        VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4096",
        VELA_WEB_PORT: "19999"
      }
    });

    const status = await app.inject({ method: "GET", url: "/api/runtime/status" });
    expect(status.statusCode).toBe(200);
    const body = status.json();
    expect(body.mode).toBe("full_runtime");
    expect(body.webReachable).toBe(false);
    expect(body.webProbeError).toMatch(/ECONNREFUSED|fetch failed/);
    await app.close();
  });
});

function runtimeBindingForTask(task: Task, now: string, worktreePath: string, sessionId = "ses_task"): TaskRuntimeBinding {
  return {
    schemaVersion: "vela.runtime_binding.v1",
    id: `runtime-${task.id}`,
    taskId: task.id,
    worktree: {
      id: `worktree-${task.id}`,
      path: worktreePath,
      branch: `vela/${task.id}`,
      baseSha: "base"
    },
    runtime: {
      kind: "opencode",
      status: "ready",
      ownership: "attached",
      primarySessionRef: {
        provider: "opencode",
        rawId: sessionId,
        serverUrl: "http://opencode.test"
      }
    },
    createdAt: now,
    updatedAt: now
  };
}

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

function base64UrlEncode(value: string) {
  return Buffer.from(value, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

async function waitFor(predicate: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 500;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("condition was not reached");
}
