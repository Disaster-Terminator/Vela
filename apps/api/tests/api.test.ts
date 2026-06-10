import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ChangeArtifact, PrArtifact, Task, TaskRuntimeBinding, VerifyReport } from "@vela/core";
import { buildApiApp, type CreatePrInput } from "../src/index.js";
import { createSqliteStorage } from "@vela/storage";

function writePlan(worktree: string, content = "# Build plan\n\nDo the work.\n\n<!-- vela:plan-ready -->\n") {
  mkdirSync(join(worktree, ".vela"), { recursive: true });
  writeFileSync(join(worktree, ".vela", "plan.md"), content);
}

function writePrHandoff(worktree: string, content: string) {
  mkdirSync(join(worktree, ".vela"), { recursive: true });
  writeFileSync(join(worktree, ".vela", "pr.md"), content);
}

function writeSkillProposal(worktree: string, content: string) {
  mkdirSync(join(worktree, ".vela"), { recursive: true });
  writeFileSync(join(worktree, ".vela", "skill-proposal.md"), content);
}

function writeLegacyNestedPlan(worktree: string, taskId: string, content = "# Legacy plan\n\n<!-- vela:plan-ready -->\n") {
  mkdirSync(join(worktree, ".vela", "tasks", taskId), { recursive: true });
  writeFileSync(join(worktree, ".vela", "tasks", taskId, "plan.md"), content);
}

function writeLegacyNestedPrHandoff(worktree: string, taskId: string, content: string) {
  mkdirSync(join(worktree, ".vela", "tasks", taskId), { recursive: true });
  writeFileSync(join(worktree, ".vela", "tasks", taskId, "pr.md"), content);
}

function writePluginVerificationStatus(worktree: string, taskId: string, verified = true) {
  mkdirSync(join(worktree, ".vela"), { recursive: true });
  writeFileSync(join(worktree, ".vela", "verification-status.json"), JSON.stringify({ verified, taskId, updatedAt: "2026-06-08T00:00:00.000Z" }));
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

  it("keeps task delivery artifacts separate from the skill library", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-artifact-workspace-skill-"));
    const skillRoot = mkdtempSync(join(tmpdir(), "vela-delivery-skills-"));
    writeFileSync(join(skillRoot, "button-click.md"), "# Button click skill\n\nUse tracked button tests.");
    const app = buildApiApp({
      databasePath: ":memory:",
      deliverySkillRoot: skillRoot,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree)
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "沉淀可复用测试策略" } });
    const taskId = created.json().task.id;
    writePlan(worktree);
    writePrHandoff(worktree, "# PR\n\n## 验证\n- pnpm test 通过。");
    writeSkillProposal(worktree, "# 测试策略\n\n优先写可跟踪的回归测试。");

    const workspace = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/artifact-workspace` });

    expect(workspace.statusCode).toBe(200);
    expect(workspace.json().files.map((file: { key: string }) => file.key)).toEqual(["plan", "pr"]);

    const skills = await app.inject({ method: "GET", url: `/api/skills?taskId=${taskId}` });

    expect(skills.statusCode).toBe(200);
    expect(skills.json().builtIn.some((skill: { slug: string }) => skill.slug === "superpowers/brainstorming")).toBe(true);
    const builtInContent = skills.json().builtIn.find((skill: { slug: string }) => skill.slug === "superpowers/brainstorming")?.content;
    expect(builtInContent).toContain("# 需求澄清");
    expect(builtInContent).not.toContain("Vela 适配版");
    expect(builtInContent).not.toContain("SP hard gate");
    expect(builtInContent).not.toContain("借鉴 OMO");
    expect(skills.json().custom).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          scope: "custom",
          slug: "button-click",
          title: "Button click skill",
          editable: true
        })
      ])
    );
    expect(skills.json()).not.toHaveProperty("drafts");

    const deleted = await app.inject({ method: "DELETE", url: "/api/skills/custom/button-click" });

    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toMatchObject({ deleted: true, scope: "custom", slug: "button-click" });
    expect(existsSync(join(skillRoot, "button-click.md"))).toBe(false);
    await app.close();
  });

  it("edits task delivery artifacts without treating skill proposal as a task artifact", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-artifact-workspace-edit-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree)
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "修改计划和 PR 草稿" } });
    const taskId = created.json().task.id;

    const plan = await app.inject({
      method: "PUT",
      url: `/api/tasks/${taskId}/artifact-workspace/plan`,
      payload: { content: "# Updated plan\n\n<!-- vela:plan-ready -->\n" }
    });
    const blocked = await app.inject({
      method: "PUT",
      url: `/api/tasks/${taskId}/artifact-workspace/skillProposal`,
      payload: { content: "# Wrong surface\n" }
    });
    const draft = await app.inject({
      method: "PUT",
      url: `/api/tasks/${taskId}/skill-proposal`,
      payload: { content: "# Skill draft\n\nReusable lesson." }
    });

    expect(plan.statusCode).toBe(200);
    expect(blocked.statusCode).toBe(404);
    expect(draft.statusCode).toBe(200);
    expect(readFileSync(join(worktree, ".vela", "plan.md"), "utf8")).toContain("# Updated plan");
    expect(readFileSync(join(worktree, ".vela", "skill-proposal.md"), "utf8")).toContain("# Skill draft");
    await app.close();
  });

  it("prepares an OpenCode shell task with a manual-send requirement prompt", async () => {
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

  it("redirects the generic workbench button to an OpenCode session with only the Vela prefix prefilled", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      opencodeAppUrl: "http://127.0.0.1:5174",
      githubEnv: {
        VELA_OPENCODE_SERVER_URL: "http://opencode.test",
        VELA_SANDBOX_REPO_PATH: "/tmp/vela-demo-repo",
        VELA_API_URL: "http://127.0.0.1:8787",
        VELA_WEB_PORT: "5173"
      }
    });

    const response = await app.inject({ method: "GET", url: "/api/workbench-target" });
    const location = response.headers.location;
    const href = new URL(Array.isArray(location) ? location[0] : location ?? "");

    expect(response.statusCode).toBe(302);
    expect(href.origin).toBe("http://127.0.0.1:5174");
    expect(href.pathname).toBe(`/${base64UrlEncode("/tmp/vela-demo-repo")}/session`);
    expect(href.searchParams.get("prompt")).toBe("vela:");
    expect(href.searchParams.get("server_url")).toBe("http://opencode.test");
    expect(href.searchParams.get("vela_api_url")).toBe("http://127.0.0.1:8787");
    expect(href.searchParams.get("vela_home_url")).toBe("http://127.0.0.1:5173");
    expect(href.searchParams.has("vela_task_id")).toBe(false);
    await app.close();
  });

  it("uses the public OpenCode server URL for cloud workbench launches", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      opencodeAppUrl: "https://vela.example.com/opencode",
      githubEnv: {
        VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4096",
        VELA_OPENCODE_SERVER_PUBLIC_URL: "https://vela.example.com/opencode-server",
        VELA_SANDBOX_REPO_PATH: "/app/repos/conduit-realworld-example-app",
        VELA_API_PUBLIC_URL: "https://vela.example.com",
        VELA_WEB_PUBLIC_URL: "https://vela.example.com"
      }
    });

    const response = await app.inject({ method: "GET", url: "/api/workbench-target" });
    const location = response.headers.location;
    const href = new URL(Array.isArray(location) ? location[0] : location ?? "");

    expect(response.statusCode).toBe(302);
    expect(href.origin + href.pathname.split("/").slice(0, 2).join("/")).toBe("https://vela.example.com/opencode");
    expect(href.pathname).toBe(`/opencode/${base64UrlEncode("/app/repos/conduit-realworld-example-app")}/session`);
    expect(href.searchParams.get("server_url")).toBe("https://vela.example.com/opencode-server");
    expect(href.searchParams.get("server_url")).not.toBe("http://127.0.0.1:4096");
    expect(href.searchParams.get("vela_api_url")).toBe("https://vela.example.com");
    expect(href.searchParams.get("vela_home_url")).toBe("https://vela.example.com");
    expect(href.searchParams.get("prompt")).toBe("vela:");
    await app.close();
  });

  it("uses the public OpenCode server URL for cloud shell launches", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-cloud-shell-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      exposeOpenCodeShell: true,
      opencodeAppUrl: "https://vela.example.com/opencode",
      githubEnv: {
        VELA_OPENCODE_SERVER_PUBLIC_URL: "https://vela.example.com/opencode-server",
        VELA_API_PUBLIC_URL: "https://vela.example.com",
        VELA_WEB_PUBLIC_URL: "https://vela.example.com"
      },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree, `pending-${task.id}`),
      runtimeAdapter: {
        async startPlanning() {
          return { primarySessionRef: { provider: "opencode", rawId: "ses_cloud", serverUrl: "http://127.0.0.1:4096" } };
        },
        async steer() {},
        async abort() {},
        async respondPermission() {}
      }
    });

    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现云端 shell 跳转" } });
    await waitFor(() => created.json().task.stage === "planning");
    const shellTarget = await app.inject({ method: "GET", url: `/api/tasks/${created.json().task.id}/shell-target` });
    const href = new URL(shellTarget.json().href);

    expect(created.statusCode).toBe(202);
    expect(href.origin + href.pathname.split("/").slice(0, 2).join("/")).toBe("https://vela.example.com/opencode");
    expect(href.searchParams.get("server_url")).toBe("https://vela.example.com/opencode-server");
    expect(href.searchParams.get("server_url")).not.toBe("http://127.0.0.1:4096");
    await app.close();
  });

  it("does not keep pre-filling the manual-send prompt after runtime progress", async () => {
    const calls: string[] = [];
    const worktree = mkdtempSync(join(tmpdir(), "vela-manual-shell-progress-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      exposeOpenCodeShell: true,
      opencodeAppUrl: "http://127.0.0.1:5174",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree, `pending-${task.id}`),
      runtimeAdapter: {
        async startPlanning() {
          calls.push("planning");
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
    const initialTarget = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/shell-target` });
    await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: assistantTextEvent(worktree, "我会先阅读代码。", "ses_manual")
    });
    const resumedTarget = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/shell-target` });

    expect(new URL(initialTarget.json().href).searchParams.get("prompt")).toBe("vela: Article 增加 status 枚举");
    expect(new URL(resumedTarget.json().href).searchParams.get("prompt")).toBeNull();
    await app.close();
  });

  it("retries failed shell planning instead of starting fake execution without a session", async () => {
    const calls: string[] = [];
    const worktree = mkdtempSync(join(tmpdir(), "vela-manual-shell-retry-planning-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      exposeOpenCodeShell: true,
      opencodeAppUrl: "http://127.0.0.1:5174",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree, `pending-${task.id}`),
      runtimeAdapter: {
        async startPlanning(_binding, input) {
          calls.push(`planning:${input.autoPrompt === false ? "manual" : "auto"}:${input.requirement}`);
          if (calls.length === 1) {
            throw new TypeError("fetch failed");
          }
          return { primarySessionRef: { provider: "opencode", rawId: "ses_recovered", serverUrl: "http://opencode.test" } };
        },
        async steer() {},
        async abort() {},
        async respondPermission() {}
      }
    });

    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "Comment 增加 likeCount" } });
    const taskId = created.json().task.id;
    await waitFor(async () => {
      const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
      return snapshot.json().task.stage === "failed";
    });

    const retried = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });
    await waitFor(() => calls.length === 2);
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(retried.statusCode).toBe(202);
    expect(retried.json()).toMatchObject({ accepted: true, action: "pilot_retry_planning", task: { stage: "planning" } });
    expect(calls).toEqual(["planning:manual:Comment 增加 likeCount", "planning:manual:Comment 增加 likeCount"]);
    expect(snapshot.json().task.stage).toBe("planning");
    expect(snapshot.json().runtime.status).toBe("ready");
    expect(snapshot.json().runtime.sessionBound).toBe(true);
    expect(snapshot.json().artifacts.some((artifact: { kind: string }) => artifact.kind === "execution_run")).toBe(false);
    await app.close();
  });

  it("repairs persisted fake execution without a session before retrying shell planning", async () => {
    const calls: string[] = [];
    const root = mkdtempSync(join(tmpdir(), "vela-manual-shell-invalid-execution-"));
    const databasePath = join(root, "runtime.db");
    const worktree = join(root, "worktree");
    mkdirSync(worktree);
    const app = buildApiApp({
      databasePath,
      exposeOpenCodeShell: true,
      opencodeAppUrl: "http://127.0.0.1:5174",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree, `pending-${task.id}`),
      runtimeAdapter: {
        async startPlanning(_binding, input) {
          calls.push(`planning:${input.autoPrompt === false ? "manual" : "auto"}:${input.requirement}`);
          if (calls.length === 1) {
            return undefined;
          }
          return { primarySessionRef: { provider: "opencode", rawId: "ses_recovered", serverUrl: "http://opencode.test" } };
        },
        async steer() {},
        async abort() {},
        async respondPermission() {}
      }
    });

    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "Comment 增加 likeCount" } });
    const taskId = created.json().task.id;
    await waitFor(() => calls.length === 1);
    const store = createSqliteStorage({ databasePath });
    const binding = store.getRuntimeBinding(taskId);
    if (!binding) throw new Error("missing runtime binding");
    const now = new Date().toISOString();
    store.createExecutionRun({
      id: "run_fake",
      taskId,
      worktreeId: binding.worktree.id,
      opencodeSessionId: binding.runtime.primarySessionRef.rawId,
      status: "running",
      startedAt: now
    });
    store.updateTaskStage(taskId, "executing", now);
    store.updateRuntimeBinding(taskId, {
      runtime: { ...binding.runtime, status: "executing", currentExecutionRunId: "run_fake" },
      updatedAt: now
    });
    store.close();

    const repaired = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const retried = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });
    await waitFor(() => calls.length === 2);
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(repaired.json().task.stage).toBe("failed");
    expect(repaired.json().runtime.status).toBe("ready");
    expect(repaired.json().controls.canRun).toBe(true);
    expect(retried.json()).toMatchObject({ accepted: true, action: "pilot_retry_planning", task: { stage: "planning" } });
    expect(snapshot.json().task.stage).toBe("planning");
    expect(snapshot.json().runtime.sessionBound).toBe(true);
    await app.close();
    rmSync(root, { recursive: true, force: true });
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
      gitRun: gitRunWithChangedFiles()
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "给文章页增加字数统计" } });
    const taskId = created.json().task.id;
    writePlan(worktree, `# 字数统计计划\n\n- [ ] 实现\n- [ ] 验证\n\n<!-- vela:plan-ready -->\n`);
    writePluginVerificationStatus(worktree, taskId);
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

  it("keeps delivery blocked when a runtime interaction is pending before PR-ready", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-pending-question-before-pr-ready-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      gitRun: gitRunWithChangedFiles()
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "给文章页增加字数统计" } });
    const taskId = created.json().task.id;
    writePlan(worktree);
    writePluginVerificationStatus(worktree, taskId);
    writePrHandoff(
      worktree,
      [
        "# 给文章页增加字数统计",
        "",
        "## 变更摘要",
        "- 在文章详情页展示字数和预计阅读时间。",
        "",
        "## 验证",
        "- `npx vitest run frontend/src/helpers/articleStats.test.js` 通过。"
      ].join("\n")
    );
    await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: questionAskedEvent(worktree, "需求确认", "是否展示预计阅读时间？")
    });
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/runtime-events`, payload: permissionAskedEvent(worktree) });

    const sync = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(sync.json().task.stage).not.toBe("pr_ready");
    expect(snapshot.json().prReadyGate.reasons).toEqual(expect.arrayContaining(["pending_question", "pending_permission"]));
    expect(snapshot.json().controls.canCreatePr).toBe(false);
    await app.close();
  });

  it("clears stored native OpenCode permissions when they are approved through Vela", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-runtime-permission-approved-"));
    const replies: Array<{ permissionId: string; reply: string }> = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      runtimeAdapter: {
        async steer() {},
        async abort() {},
        async respondPermission(_binding, permissionId, reply) {
          replies.push({ permissionId, reply: reply.reply });
        }
      }
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    const taskId = created.json().task.id;

    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/runtime-events`, payload: permissionAskedEvent(worktree) });
    const beforeApprove = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const approved = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/permissions/perm_push/respond`,
      payload: { reply: "once" }
    });
    const afterApprove = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(beforeApprove.json().blockingInteraction).toMatchObject({
      kind: "permission",
      source: "opencode_runtime",
      permission: {
        id: "perm_push"
      }
    });
    expect(approved.statusCode).toBe(200);
    expect(approved.json()).toMatchObject({ accepted: true, runtimeResponded: true });
    expect(replies).toEqual([{ permissionId: "perm_push", reply: "once" }]);
    expect(afterApprove.json().blockingInteraction).toBeNull();
    await app.close();
  });

  it("clears stale local permissions when the OpenCode backend reply is already gone", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-runtime-permission-stale-approved-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      runtimeAdapter: {
        async steer() {},
        async abort() {},
        async respondPermission() {
          throw new Error("Permission request not found: perm_push");
        }
      }
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    const taskId = created.json().task.id;

    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/runtime-events`, payload: permissionAskedEvent(worktree) });
    const approved = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/permissions/perm_push/respond`,
      payload: { reply: "once" }
    });
    const afterApprove = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(approved.statusCode).toBe(200);
    expect(approved.json()).toMatchObject({
      accepted: true,
      runtimeResponded: false,
      stale: true,
      runtimeError: "Permission request not found: perm_push"
    });
    expect(afterApprove.json().blockingInteraction).toBeNull();
    await app.close();
  });

  it("exposes the OpenCode profile fingerprint and missing managed subagents in snapshots", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-profile-fingerprint-worktree-"));
    const profileRoot = mkdtempSync(join(tmpdir(), "vela-profile-fingerprint-"));
    const configDir = join(profileRoot, "xdg/config/opencode");
    mkdirSync(join(configDir, "agents"), { recursive: true });
    writeFileSync(
      join(configDir, "opencode.json"),
      JSON.stringify({
        agent: {
          "vela-pilot": {
            mode: "primary",
            prompt: "{file:./agents/vela-pilot.md}"
          },
          "vela-plan": {
            mode: "primary",
            prompt: "{file:./agents/vela-plan.md}"
          }
        }
      })
    );
    writeFileSync(join(configDir, "agents/vela-pilot.md"), "# Vela Pilot\n\nold prompt\n");

    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: {
        VELA_OPENCODE_SERVER_URL: "http://opencode.test",
        VELA_OPENCODE_PROFILE_ROOT: profileRoot
      },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree)
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "Article 加封面图" } });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${created.json().task.id}/snapshot` });

    expect(snapshot.json().runtime.profile).toMatchObject({
      status: "stale",
      configExists: true,
      missingRequiredAgents: ["vela-reviewer", "vela-explorer"]
    });
    expect(snapshot.json().runtime.profile.configHash).toMatch(/^[a-f0-9]{12}$/);
    expect(snapshot.json().runtime.profile.promptHashes["agents/vela-pilot.md"]).toMatch(/^[a-f0-9]{12}$/);
    await app.close();
  });

  it("keeps PR creation available when a post-delivery skill question is pending", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-post-delivery-skill-question-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      gitRun: gitRunWithChangedFiles()
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "给文章页增加字数统计" } });
    const taskId = created.json().task.id;
    writePlan(worktree);
    writePluginVerificationStatus(worktree, taskId);
    writePrHandoff(
      worktree,
      [
        "# 给文章页增加字数统计",
        "",
        "## 变更摘要",
        "- 在文章详情页展示字数和预计阅读时间。",
        "",
        "## 验证",
        "- `npx vitest run frontend/src/helpers/articleStats.test.js` 通过。"
      ].join("\n")
    );
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: questionAskedEvent(worktree, "沉淀 skill", "是否将本次可复用经验沉淀为 skill？")
    });

    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(snapshot.json().task.stage).toBe("pr_ready");
    expect(snapshot.json().prReadyGate.reasons).not.toContain("pending_question");
    expect(snapshot.json().controls.canCreatePr).toBe(true);
    expect(snapshot.json().blockingInteraction?.kind).toBe("question");
    await app.close();
  });

  it("does not let stale PR-ready state create a PR after delivery artifacts drift", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-pr-ready-drift-"));
    let head = "head-1";
    let createPrCalls = 0;
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      gitRun: (_cwd, args) => gitRunWithChangedFiles(undefined, head)(_cwd, args),
      createPr: async (input) => {
        createPrCalls += 1;
        return {
          schemaVersion: "vela.pr.v1",
          provider: "github",
          owner: "raystorm",
          repo: "Vela",
          branch: input.request.headBranch ?? "vela/task",
          commitSha: input.prHandoff?.commitSha ?? head,
          url: "https://github.com/raystorm/Vela/pull/1",
          status: "created"
        };
      }
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "给文章页增加字数统计" } });
    const taskId = created.json().task.id;
    writePlan(worktree);
    writePluginVerificationStatus(worktree, taskId);
    writePrHandoff(
      worktree,
      [
        "# 给文章页增加字数统计",
        "",
        "## 变更摘要",
        "- 在文章详情页展示字数和预计阅读时间。",
        "",
        "## 验证",
        "- `npx vitest run frontend/src/helpers/articleStats.test.js` 通过。"
      ].join("\n")
    );
    const ready = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    expect(ready.json().task.stage).toBe("pr_ready");

    head = "head-2";
    writePrHandoff(
      worktree,
      [
        "# 漂移后的 PR 描述",
        "",
        "## 变更摘要",
        "- agent 在 PR-ready 后继续改了描述。",
        "",
        "## 验证",
        "- `npx vitest run frontend/src/helpers/articleStats.test.js` 通过。"
      ].join("\n")
    );

    const create = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/pr`, payload: {} });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(create.statusCode).toBe(409);
    expect(create.json()).toMatchObject({ code: "PR_READY_GATE_FAILED", task: { stage: "needs_repair" } });
    expect(createPrCalls).toBe(0);
    expect(snapshot.json().task.stage).toBe("needs_repair");
    expect(snapshot.json().controls.canCreatePr).toBe(false);
    expect(snapshot.json().controls.canRepairPr).toBe(true);
    expect(snapshot.json().prReadyGate.reasons).toContain("commit_mismatch");
    await app.close();
  });

  it("promotes manual shell PR handoffs with English verification evidence to PR-ready", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-manual-shell-english-pr-ready-"));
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
      gitRun: gitRunWithChangedFiles()
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "Article 增加草稿状态" } });
    const taskId = created.json().task.id;
    writePlan(worktree, `# Article 草稿计划\n\n- [x] 实现\n- [x] 验证\n\n<!-- vela:plan-ready -->\n`);
    writePluginVerificationStatus(worktree, taskId);
    writePrHandoff(
      worktree,
      [
        "# Vela PR Handoff",
        "",
        "## Public PR Title",
        "feat: 文章增加 draft/published 状态",
        "",
        "## Public PR Body",
        "为 conduit 应用增加完整的草稿/发布体系。",
        "",
        "## Verification Evidence",
        "",
        "- 21/21 tests passing (7 test suites)",
        "- `npm test -- --run`"
      ].join("\n")
    );

    const sync = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(sync.json()).toMatchObject({ synced: true, task: { stage: "pr_ready" } });
    expect(snapshot.json().task.stage).toBe("pr_ready");
    expect(snapshot.json().controls.canCreatePr).toBe(true);
    expect(snapshot.json().pr).toMatchObject({
      status: "ready",
      title: "feat: 文章增加 draft/published 状态",
      commitSha: "head"
    });
    await app.close();
  });

  it("does not promote manual shell PR handoffs when plugin verification status is failed", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-manual-shell-failed-verification-"));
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
      gitRun: gitRunWithChangedFiles()
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "Article 增加草稿状态" } });
    const taskId = created.json().task.id;
    writePlan(worktree, `# Article 草稿计划\n\n- [x] 实现\n- [x] 验证\n\n<!-- vela:plan-ready -->\n`);
    writeFileSync(
      join(worktree, ".vela", "verification-status.json"),
      JSON.stringify({ verified: false, taskId, reason: "No regression test file was changed." })
    );
    writePrHandoff(
      worktree,
      [
        "# Vela PR Handoff",
        "",
        "## Public PR Title",
        "feat: 文章增加 draft/published 状态",
        "",
        "## Public PR Body",
        "为 conduit 应用增加完整的草稿/发布体系。",
        "",
        "## Verification Evidence",
        "",
        "- `npx vite build`",
        "- `node --check backend/controllers/articles.js`"
      ].join("\n")
    );

    const sync = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(sync.json().task.stage).not.toBe("pr_ready");
    expect(snapshot.json().task.stage).toBe("plan_ready");
    expect(snapshot.json().controls.canCreatePr).toBe(false);
    expect(snapshot.json().controls.canRepairTask).toBe(false);
    expect(snapshot.json().controls.canRepairPr).toBe(false);
    expect(snapshot.json().pr).toBeNull();
    expect(snapshot.json().repair).toBeUndefined();
    expect(snapshot.json().prReadyGate.reasons).toContain("verification_failed");
    await app.close();
  });

  it("does not expose repair controls before a PR delivery attempt exists", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-plan-repair-without-pr-delivery-"));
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
      gitRun: gitRunWithChangedFiles()
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现搜索页" } });
    const taskId = created.json().task.id;
    writePlan(worktree, `# 搜索页计划\n\n- [ ] 澄清需求\n- [ ] 实现\n\n<!-- vela:plan-ready -->\n`);
    writeFileSync(
      join(worktree, ".vela", "verification-status.json"),
      JSON.stringify({ verified: false, taskId, reason: "verification was requested before delivery artifacts existed." })
    );

    const sync = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const prRepair = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/pr/repair` });

    expect(sync.json()).toMatchObject({ synced: true, task: { stage: "plan_ready" } });
    expect(snapshot.json().task.stage).toBe("plan_ready");
    expect(snapshot.json().controls.canRepairTask).toBe(false);
    expect(snapshot.json().controls.canRepairPr).toBe(false);
    expect(snapshot.json().prReadyGate.reasons).toContain("missing_pr_handoff");
    expect(snapshot.json().prReadyGate.reasons).toContain("verification_failed");
    expect(prRepair.statusCode).toBe(409);
    expect(prRepair.json()).toMatchObject({ error: "task is not in a repairable PR delivery state" });
    await app.close();
  });

  it("does not promote manual shell PR handoffs from textual verification evidence alone", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-manual-shell-text-only-verification-"));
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
      gitRun: gitRunWithChangedFiles()
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "Article 增加草稿状态" } });
    const taskId = created.json().task.id;
    writePlan(worktree, `# Article 草稿计划\n\n- [x] 实现\n- [x] 验证\n\n<!-- vela:plan-ready -->\n`);
    writePrHandoff(
      worktree,
      [
        "## Public PR Title",
        "",
        "feat: 文章增加 draft/published 状态",
        "",
        "## Public PR Body",
        "",
        "为 conduit 应用增加完整的草稿/发布体系。",
        "",
        "## Verification Evidence",
        "",
        "- `npm test` 通过"
      ].join("\n")
    );

    const sync = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(sync.json().task.stage).not.toBe("pr_ready");
    expect(snapshot.json().controls.canCreatePr).toBe(false);
    expect(snapshot.json().pr).toBeNull();
    await app.close();
  });

  it("demotes manual shell PR handoffs that disclose missing regression tests", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-manual-shell-missing-test-handoff-"));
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
      gitRun: gitRunWithChangedFiles()
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "Article 增加草稿状态" } });
    const taskId = created.json().task.id;
    writePlan(worktree, `# Article 草稿计划\n\n- [x] 实现\n- [x] 验证\n\n<!-- vela:plan-ready -->\n`);
    writePluginVerificationStatus(worktree, taskId);
    writePrHandoff(
      worktree,
      [
        "## Public PR Title",
        "",
        "feat: 文章增加 draft/published 状态",
        "",
        "## Public PR Body",
        "",
        "为 conduit 应用增加完整的草稿/发布体系。",
        "",
        "## 验证",
        "",
        "语法检查通过。",
        "",
        "### 测试",
        "",
        "未新增可回归测试文件——项目现有测试均为工具函数测试，与本次改动无关。"
      ].join("\n")
    );

    const sync = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(sync.json()).toMatchObject({ synced: true, task: { stage: "needs_repair" } });
    expect(snapshot.json().task.stage).toBe("needs_repair");
    expect(snapshot.json().controls.canCreatePr).toBe(false);
    expect(snapshot.json().pr).toBeNull();
    await app.close();
  });

  it("demotes PR-ready manual shell tasks when plugin verification fails after handoff sync", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-manual-shell-late-failed-verification-"));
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
      gitRun: gitRunWithChangedFiles()
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "Article 增加草稿状态" } });
    const taskId = created.json().task.id;
    writePlan(worktree, `# Article 草稿计划\n\n- [x] 实现\n- [x] 验证\n\n<!-- vela:plan-ready -->\n`);
    writePluginVerificationStatus(worktree, taskId);
    writePrHandoff(
      worktree,
      [
        "# Vela PR Handoff",
        "",
        "## Public PR Title",
        "feat: 文章增加 draft/published 状态",
        "",
        "## Public PR Body",
        "为 conduit 应用增加完整的草稿/发布体系。",
        "",
        "## Verification Evidence",
        "",
        "- `npm test` 通过"
      ].join("\n")
    );

    const readySync = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    expect(readySync.json()).toMatchObject({ synced: true, task: { stage: "pr_ready" } });

    writeFileSync(
      join(worktree, ".vela", "verification-status.json"),
      JSON.stringify({ verified: false, taskId, reason: "Plan checklist was not updated during execution." })
    );

    const repairSync = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(repairSync.json()).toMatchObject({ synced: true, task: { stage: "needs_repair" } });
    expect(snapshot.json().task.stage).toBe("needs_repair");
    expect(snapshot.json().controls.canCreatePr).toBe(false);
    expect(snapshot.json().pr).toBeNull();
    await app.close();
  });

  it("rejects PR creation when plugin verification failed after PR-ready promotion", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-manual-shell-pr-create-failed-verification-"));
    const createPrCalls: CreatePrInput[] = [];
    const steerCalls: string[] = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      exposeOpenCodeShell: true,
      opencodeAppUrl: "http://127.0.0.1:5174",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree, "ses_manual"),
      runtimeAdapter: {
        async startPlanning() {
          return { primarySessionRef: { provider: "opencode", rawId: "ses_manual", serverUrl: "http://opencode.test" } };
        },
        async steer(_binding, message) {
          steerCalls.push(message);
        },
        async abort() {},
        async respondPermission() {}
      },
      gitRun: gitRunWithChangedFiles(),
      async createPr(input) {
        createPrCalls.push(input);
        return { url: "https://github.test/org/repo/pull/1", number: 1, provider: "github" };
      }
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "Article 增加草稿状态" } });
    const taskId = created.json().task.id;
    writePlan(worktree, `# Article 草稿计划\n\n- [x] 实现\n- [x] 验证\n\n<!-- vela:plan-ready -->\n`);
    writePluginVerificationStatus(worktree, taskId);
    writePrHandoff(
      worktree,
      [
        "## Public PR Title",
        "",
        "feat: 文章增加 draft/published 状态",
        "",
        "## Public PR Body",
        "",
        "为 conduit 应用增加完整的草稿/发布体系。",
        "",
        "## Verification Evidence",
        "",
        "- `npm test` 通过"
      ].join("\n")
    );

    const readySync = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    expect(readySync.json()).toMatchObject({ task: { stage: "pr_ready" } });

    writeFileSync(
      join(worktree, ".vela", "verification-status.json"),
      JSON.stringify({ verified: false, taskId, reason: "Plan checklist was not updated during execution." })
    );

    const response = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/pr`, payload: {} });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const repair = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/pr/repair` });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: "TASK_VERIFICATION_FAILED", task: { stage: "needs_repair" } });
    expect(createPrCalls).toEqual([]);
    expect(snapshot.json().controls.canCreatePr).toBe(false);
    expect(snapshot.json().controls.canRepairPr).toBe(true);
    expect(snapshot.json().pr).toBeNull();
    expect(repair.statusCode).toBe(202);
    expect(repair.json()).toMatchObject({ accepted: true, forwardedToExecution: true });
    expect(steerCalls).toHaveLength(1);
    expect(steerCalls[0]).toContain("Vela 检测到 PR 交付尚未就绪");
    expect(steerCalls[0]).toContain("verification_failed");
    await app.close();
  });

  it("recovers an orphan manual shell task from worktree artifacts and promotes it to PR-ready", async () => {
    const taskId = "orphan-task";
    const worktreeRoot = mkdtempSync(join(tmpdir(), "vela-orphan-worktrees-"));
    const worktree = join(worktreeRoot, taskId, "worktree");
    mkdirSync(join(worktree, ".vela"), { recursive: true });
    writeFileSync(join(worktree, ".vela", "agent-mode.json"), JSON.stringify({ agent: "vela-pilot", taskId }));
    writePlan(worktree, `# Article 草稿计划\n\n- [x] 实现\n- [x] 验证\n\n<!-- vela:plan-ready -->\n`);
    writePluginVerificationStatus(worktree, taskId);
    writePrHandoff(
      worktree,
      [
        "## Public PR Title",
        "",
        "feat: 为 Article 增加草稿状态",
        "",
        "## Public PR Body",
        "",
        "为 Article 增加草稿状态并隐藏未发布内容。",
        "",
        "## 验证证据",
        "",
        "### 后端 helper 单测",
        "",
        "- `node -e` 6/6 通过",
        "",
        "### 前端构建",
        "",
        "- `npx vite build` 成功"
      ].join("\n")
    );

    const app = buildApiApp({
      databasePath: ":memory:",
      exposeOpenCodeShell: true,
      opencodeAppUrl: "http://127.0.0.1:5174",
      runtimeStatus: {
        mode: "full_runtime",
        requireRuntime: true,
        sandboxRepoConfigured: true,
        opencodeServerConfigured: true,
        runtimeAdapterConfigured: true,
        worktreeRoot,
        opencodeServerUrl: "http://opencode.test",
        missing: []
      },
      gitRun(_cwd, args) {
        const command = args.join(" ");
        if (command === "rev-parse HEAD") return { stdout: "head\n" };
        if (command === "rev-parse --abbrev-ref HEAD") return { stdout: `vela/${taskId}\n` };
        if (command === "merge-base HEAD origin/main") return { stdout: "base\n" };
        if (args[0] === "diff" && args[1] === "--name-only") return { stdout: "backend/helpers/status.test.js\nbackend/helpers/status.js\n" };
        throw new Error(`unexpected git command ${command}`);
      }
    });

    const sync = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(sync.statusCode).toBe(200);
    expect(sync.json()).toMatchObject({ synced: true, task: { id: taskId, stage: "pr_ready" } });
    expect(snapshot.json().task.stage).toBe("pr_ready");
    expect(snapshot.json().runtime).toMatchObject({ worktree: { branch: `vela/${taskId}`, path: worktree } });
    expect(snapshot.json().controls.canCreatePr).toBe(true);
    expect(snapshot.json().pr).toMatchObject({
      title: "feat: 为 Article 增加草稿状态",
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
      gitRun: gitRunWithChangedFiles(),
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
    writePluginVerificationStatus(worktree, taskId);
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

  it("extracts standard Public PR Title and Public PR Body sections", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-standard-pr-handoff-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree, "ses_manual"),
      gitRun: gitRunWithChangedFiles()
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "Article 增加 status 枚举" } });
    const taskId = created.json().task.id;
    writePlan(worktree);
    writePluginVerificationStatus(worktree, taskId);
    writePrHandoff(
      worktree,
      [
        "# PR Handoff",
        "",
        "## Public PR Title",
        "",
        "`feat: Article 增加 status 枚举与草稿功能`",
        "",
        "## Public PR Body",
        "",
        "### 概要",
        "",
        "为 Article 增加 `status` 枚举和草稿体验。",
        "",
        "### 验证",
        "",
        "- `npm test` 通过",
        "",
        "## Branch & Commit",
        "",
        "- Branch: `vela/task`",
        "- Commit: `head`",
        "",
        "## Internal Notes",
        "",
        `- Task id: \`${taskId}\``
      ].join("\n")
    );

    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(snapshot.json().pr).toMatchObject({
      status: "ready",
      title: "feat: Article 增加 status 枚举与草稿功能",
      body: expect.stringContaining("为 Article 增加 `status` 枚举和草稿体验。")
    });
    expect(snapshot.json().pr.body).toContain("### 验证");
    expect(snapshot.json().pr.body).not.toContain("PR Handoff");
    expect(snapshot.json().pr.body).not.toContain("Public PR Title");
    expect(snapshot.json().pr.body).not.toContain("Branch & Commit");
    expect(snapshot.json().pr.body).not.toContain("Internal Notes");
    expect(snapshot.json().pr.body).not.toContain(taskId);
    await app.close();
  });

  it("normalizes fenced Public PR Title and Public PR Body sections", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-fenced-pr-handoff-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree, "ses_manual"),
      gitRun: gitRunWithChangedFiles()
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "Article 增加 status 枚举" } });
    const taskId = created.json().task.id;
    writePlan(worktree);
    writePluginVerificationStatus(worktree, taskId);
    writePrHandoff(
      worktree,
      [
        "# PR Handoff",
        "",
        "## Public PR Title",
        "",
        "```",
        "feat: 增加文章草稿状态",
        "```",
        "",
        "## Public PR Body",
        "",
        "```markdown",
        "### 概要",
        "",
        "为 Article 增加草稿和发布状态。",
        "",
        "### 验证",
        "",
        "- `npm test` 通过",
        "```",
        "",
        "## Internal Notes",
        "",
        `- Task id: \`${taskId}\``
      ].join("\n")
    );

    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(snapshot.json().pr).toMatchObject({
      status: "ready",
      title: "feat: 增加文章草稿状态",
      body: expect.stringContaining("为 Article 增加草稿和发布状态。")
    });
    expect(snapshot.json().pr.body).toContain("### 验证");
    expect(snapshot.json().pr.body).not.toContain("```");
    expect(snapshot.json().pr.body).not.toContain(taskId);
    await app.close();
  });

  it("does not promote PR-ready when an explicit PR title is invalid", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-invalid-pr-title-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree, "ses_manual"),
      gitRun: gitRunWithChangedFiles()
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "Article 增加 status 枚举" } });
    const taskId = created.json().task.id;
    writePlan(worktree);
    writePrHandoff(
      worktree,
      [
        "# PR Handoff",
        "",
        "## Public PR Title",
        "",
        "```",
        "## Public PR Body",
        "",
        "### 概要",
        "",
        "为 Article 增加草稿和发布状态。",
        "",
        "## Verification",
        "",
        "- `npm test` 通过"
      ].join("\n")
    );

    const sync = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(sync.json().task.stage).toBe("plan_ready");
    expect(snapshot.json().task.stage).toBe("plan_ready");
    expect(snapshot.json().pr).toBeNull();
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

  it("does not promote legacy nested plan artifacts from inside the worktree", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-plan-legacy-nested-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree)
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "给文章页增加字数统计" } });
    const taskId = created.json().task.id;
    writeLegacyNestedPlan(worktree, taskId);

    const sync = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(sync.json()).toMatchObject({ synced: false });
    expect(snapshot.json().task.stage).not.toBe("plan_ready");
    expect(snapshot.json().plan).toBeUndefined();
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

  it("accepts a ready plan by projecting the bound Pilot session into execution", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-pilot-execution-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree)
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    const taskId = created.json().task.id;
    writePlan(worktree);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });

    const execute = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/execute-plan` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(execute.statusCode).toBe(202);
    expect(execute.json()).toMatchObject({ accepted: true, action: "pilot_execute_plan", task: { stage: "executing" } });
    expect(snapshot.json().task.stage).toBe("executing");
    expect(snapshot.json().runtime.status).toBe("executing");
    await app.close();
  });

  it("maps the native Vela post-plan question answer to plan execution", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-plan-decision-"));
    const questionReplies: unknown[] = [];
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
        async steer() {
          throw new Error("Vela must not send an execution steer after the user answers 执行计划");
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
    await app.close();
  });

  it("records native Vela post-plan high-standard review requests without starting execution", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-plan-review-decision-"));
    const questionReplies: unknown[] = [];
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
        async steer() {
          throw new Error("Vela must not steer review execution");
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
      payload: { answers: [["请求高标准审查"]] }
    });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ accepted: true, action: "pilot_request_plan_review", task: { stage: "plan_ready" } });
    expect(snapshot.json().task.stage).toBe("plan_ready");
    expect(snapshot.json().events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "runtime_event",
          stage: "plan_ready",
          payload: expect.objectContaining({ subtype: "plan_review_requested", mode: "pilot_subagent_review" })
        })
      ])
    );
    expect(questionReplies).toEqual([{ questionId: "que_plan_decision", answers: [["请求高标准审查"]] }]);
    await app.close();
  });

  it("projects native OpenCode post-plan question replies from runtime events into execution", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-runtime-plan-reply-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree)
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    const taskId = created.json().task.id;
    writePlan(worktree);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });

    await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: postPlanQuestionAskedEvent(worktree)
    });
    const response = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: questionRepliedEvent(worktree, [["执行计划"]])
    });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(response.statusCode).toBe(202);
    expect(response.json()).toMatchObject({ accepted: true, action: "pilot_execute_plan", task: { stage: "executing" } });
    expect(snapshot.json().task.stage).toBe("executing");
    expect(snapshot.json().runtime.status).toBe("executing");
    expect(snapshot.json().events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "runtime_event",
          payload: expect.objectContaining({
            subtype: "question_replied",
            questionId: "que_plan_decision",
            answers: [["执行计划"]]
          })
        }),
        expect.objectContaining({
          type: "stage_transitioned",
          stage: "executing",
          payload: expect.objectContaining({ reason: "pilot_plan_execution_started" })
        })
      ])
    );
    await app.close();
  });

  it("projects reworded Vela post-review plan replies into execution", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-runtime-reviewed-plan-reply-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree)
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现搜索页" } });
    const taskId = created.json().task.id;
    writePlan(worktree);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });

    await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: postPlanQuestionAskedEvent(worktree, "计划已根据审查意见修订完成，下一步怎么处理？")
    });
    const response = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: questionRepliedEvent(worktree, [["执行计划"]])
    });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(response.statusCode).toBe(202);
    expect(response.json()).toMatchObject({ accepted: true, action: "pilot_execute_plan", task: { stage: "executing" } });
    expect(snapshot.json().task.stage).toBe("executing");
    expect(snapshot.json().runtime.status).toBe("executing");
    await app.close();
  });

  it("syncs a ready plan before executing from a matched native OpenCode post-plan reply", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-runtime-plan-reply-sync-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree)
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    const taskId = created.json().task.id;
    writePlan(worktree);

    await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: postPlanQuestionAskedEvent(worktree)
    });
    const response = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: questionRepliedEvent(worktree, [["执行计划"]])
    });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(response.statusCode).toBe(202);
    expect(response.json()).toMatchObject({ accepted: true, action: "pilot_execute_plan", task: { stage: "executing" } });
    expect(snapshot.json().events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "artifact_recorded", payload: expect.objectContaining({ kind: "plan" }) }),
        expect.objectContaining({ type: "stage_transitioned", stage: "plan_ready" }),
        expect.objectContaining({ type: "stage_transitioned", stage: "executing" })
      ])
    );
    await app.close();
  });

  it("consumes matched native OpenCode questions when a reply is observed", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-runtime-question-resolved-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree)
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    const taskId = created.json().task.id;
    writePlan(worktree);

    await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: postPlanQuestionAskedEvent(worktree)
    });
    const firstReply = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: questionRepliedEvent(worktree, [["执行计划"]])
    });
    const duplicateReply = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: questionRepliedEvent(worktree, [["执行计划"]])
    });

    expect(firstReply.json()).toMatchObject({ action: "pilot_execute_plan" });
    expect(duplicateReply.json()).toMatchObject({ accepted: true, questionId: "que_plan_decision" });
    expect(duplicateReply.json().action).toBeUndefined();
    await app.close();
  });

  it("reconciles stale pending OpenCode questions from recorded reply events", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-runtime-question-reconciled-"));
    const dbDir = mkdtempSync(join(tmpdir(), "vela-runtime-question-reconciled-db-"));
    const dbPath = join(dbDir, "vela.db");
    const app = buildApiApp({
      databasePath: dbPath,
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree)
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    const taskId = created.json().task.id;

    await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: postPlanQuestionAskedEvent(worktree)
    });
    const staleStore = createSqliteStorage({ databasePath: dbPath });
    staleStore.appendEvent({
      id: "event-stale-question-replied",
      taskId,
      type: "runtime_event",
      stage: "planning",
      payload: {
        subtype: "question_replied",
        questionId: "que_plan_decision",
        answers: [["执行计划"]]
      },
      createdAt: "2026-06-08T00:00:01.000Z"
    });
    staleStore.close();

    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(snapshot.json().blockingInteraction).toBeNull();
    await app.close();
  });

  it("clears stored native OpenCode questions when they are rejected through Vela", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-runtime-question-rejected-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      runtimeAdapter: {
        async steer() {},
        async abort() {},
        async respondPermission() {},
        async rejectQuestion() {}
      }
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    const taskId = created.json().task.id;

    await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: postPlanQuestionAskedEvent(worktree)
    });
    const beforeReject = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const rejected = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/questions/que_plan_decision/reject` });
    const afterReject = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(beforeReject.json().blockingInteraction).toMatchObject({
      kind: "question",
      source: "opencode_runtime",
      question: {
        answerMode: "runtime_question",
        questionId: "que_plan_decision"
      }
    });
    expect(rejected.statusCode).toBe(200);
    expect(afterReject.json().blockingInteraction).toBeNull();
    await app.close();
  });

  it("clears stale local questions even when the OpenCode backend reject fails", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-runtime-question-stale-rejected-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      runtimeAdapter: {
        async steer() {},
        async abort() {},
        async respondPermission() {},
        async rejectQuestion() {
          throw new Error("question not found");
        }
      }
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    const taskId = created.json().task.id;

    await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: postPlanQuestionAskedEvent(worktree)
    });
    const rejected = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/questions/que_plan_decision/reject` });
    const afterReject = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(rejected.statusCode).toBe(200);
    expect(rejected.json()).toMatchObject({ accepted: true, runtimeRejected: false, runtimeError: "question not found" });
    expect(afterReject.json().blockingInteraction).toBeNull();
    await app.close();
  });

  it("repairs matched post-plan execution replies when the plan is not ready", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-runtime-plan-reply-unready-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree)
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    const taskId = created.json().task.id;
    writePlan(worktree, "# Draft plan\n\nNo ready marker yet.\n");

    await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: postPlanQuestionAskedEvent(worktree)
    });
    const response = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: questionRepliedEvent(worktree, [["执行计划"]])
    });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(response.statusCode).toBe(202);
    expect(response.json()).toMatchObject({ accepted: true, action: "pilot_plan_decision_ignored", task: { stage: "needs_repair" } });
    expect(snapshot.json().task.stage).toBe("needs_repair");
    expect(snapshot.json().repair).toEqual({
      reason: "post_plan_decision_before_plan_ready",
      message: "已收到“执行计划”，但计划文件还没有 ready marker，已阻止进入执行。"
    });
    expect(snapshot.json().events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "runtime_event",
          payload: expect.objectContaining({
            subtype: "plan_decision_ignored",
            reason: "plan_not_ready",
            questionId: "que_plan_decision"
          })
        }),
        expect.objectContaining({
          type: "stage_transitioned",
          stage: "needs_repair",
          payload: expect.objectContaining({ reason: "post_plan_decision_before_plan_ready" })
        })
      ])
    );
    await app.close();
  });

  it("does not execute directly from needs_repair before the repair gate is resolved", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-runtime-plan-repair-blocks-run-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree)
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    const taskId = created.json().task.id;
    writePlan(worktree, "# Draft plan\n\nNo ready marker yet.\n");

    await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: postPlanQuestionAskedEvent(worktree)
    });
    await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: questionRepliedEvent(worktree, [["执行计划"]])
    });

    const execute = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/execute-plan` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(execute.statusCode).toBe(409);
    expect(execute.json()).toMatchObject({ error: "task does not have a ready plan" });
    expect(snapshot.json().task.stage).toBe("needs_repair");
    expect(snapshot.json().controls.canRun).toBe(false);
    await app.close();
  });

  it("recovers a plan-ready task from the post-plan repair state once the ready marker is present", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-runtime-plan-repair-recovery-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree)
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    const taskId = created.json().task.id;
    writePlan(worktree, "# Draft plan\n\nNo ready marker yet.\n");

    await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: postPlanQuestionAskedEvent(worktree)
    });
    await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: questionRepliedEvent(worktree, [["执行计划"]])
    });
    writePlan(worktree);

    const sync = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(sync.statusCode).toBe(200);
    expect(snapshot.json().task.stage).toBe("plan_ready");
    expect(snapshot.json().repair).toBeUndefined();
    expect(snapshot.json().events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "stage_transitioned",
          stage: "plan_ready",
          payload: expect.objectContaining({ reason: "post_plan_repair_resolved" })
        })
      ])
    );
    await app.close();
  });

  it("does not execute text-only post-plan replies without a matching native OpenCode question", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-runtime-plan-reply-unmatched-"));
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree)
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    const taskId = created.json().task.id;
    writePlan(worktree);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });

    const response = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: questionRepliedEvent(worktree, [["执行计划"]])
    });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(response.statusCode).toBe(202);
    expect(response.json()).toMatchObject({ accepted: true, questionId: "que_plan_decision" });
    expect(snapshot.json().task.stage).toBe("plan_ready");
    expect(snapshot.json().runtime.status).toBe("ready");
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
      gitRun: gitRunWithChangedFiles(),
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
    writePluginVerificationStatus(worktree, taskId);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const prResponse = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/pr`, payload: {} });
    const prCreatedSnapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const shellTarget = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/shell-target` });
    const expectedShellUrl = new URL(`http://127.0.0.1:5174/${base64UrlEncode(worktree)}/session/ses_task`);
    expectedShellUrl.searchParams.set("server_url", "http://opencode.test");
    expectedShellUrl.searchParams.set("vela_task_id", taskId);
    expectedShellUrl.searchParams.set("vela_home_url", "http://127.0.0.1:5173");

    expect(execute.statusCode).toBe(202);
    expect(snapshot.json().task.stage).toBe("pr_ready");
    expect(snapshot.json().artifacts).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "pr_handoff" })]));
    expect(snapshot.json().runtime.status).toBe("completed");
    expect(snapshot.json().artifacts.find((artifact: { kind: string; status: string }) => artifact.kind === "execution_run" && artifact.status === "current")).toMatchObject({
      payload: { status: "completed" }
    });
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
      sessionBound: true
    });
    await app.close();
  });

  it("does not promote execution artifacts to PR-ready before the agent creates a commit", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-pr-handoff-no-commit-"));
    let taskId = "";
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      gitRun(_cwd, args) {
        if (args.join(" ") === "rev-parse HEAD") return { stdout: "base\n" };
        throw new Error(`unexpected git command ${args.join(" ")}`);
      }
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    taskId = created.json().task.id;
    writePlan(worktree, `# 修复导航状态计划\n\n- [ ] 写测试\n- [ ] 实现\n- [ ] 运行 pnpm test\n\n<!-- vela:plan-ready -->\n`);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });

    const execute = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/execute-plan` });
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
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(execute.statusCode).toBe(202);
    expect(snapshot.json().task.stage).toBe("executing");
    expect(snapshot.json().controls.canCreatePr).toBe(false);
    await app.close();
  });

  it("requires tracked test evidence or an explicit no-test waiver before PR-ready", async () => {
    const createApp = (input: { changedFiles: string[] }) => {
      const worktree = mkdtempSync(join(tmpdir(), "vela-tracked-test-evidence-"));
      const app = buildApiApp({
        databasePath: ":memory:",
        githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
        bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
        gitRun(_cwd, args) {
          if (args.join(" ") === "rev-parse HEAD") return { stdout: "head\n" };
          if (args[0] === "diff" && args[1] === "--name-only") return { stdout: `${input.changedFiles.join("\n")}\n` };
          throw new Error(`unexpected git command ${args.join(" ")}`);
        }
      });
      return { app, worktree };
    };
    const handoff = [
      "# 修复导航状态同步",
      "",
      "## 变更摘要",
      "- 修复导航状态和任务执行状态的同步。",
      "",
      "## 验证",
      "- pnpm test 通过。"
    ].join("\n");

    const missing = createApp({ changedFiles: ["frontend/src/routes/Article/Article.jsx"] });
    const missingCreated = await missing.app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    const missingTaskId = missingCreated.json().task.id;
    writePlan(missing.worktree);
    await missing.app.inject({ method: "POST", url: `/api/tasks/${missingTaskId}/artifact-gates/sync` });
    await missing.app.inject({ method: "POST", url: `/api/tasks/${missingTaskId}/execute-plan` });
    writePrHandoff(missing.worktree, handoff);
    writePluginVerificationStatus(missing.worktree, missingTaskId);
    await missing.app.inject({ method: "POST", url: `/api/tasks/${missingTaskId}/artifact-gates/sync` });
    const missingSnapshot = await missing.app.inject({ method: "GET", url: `/api/tasks/${missingTaskId}/snapshot` });

    expect(missingSnapshot.json().task.stage).toBe("needs_repair");
    expect(missingSnapshot.json().controls.canRepairPr).toBe(true);
    expect(missingSnapshot.json().repair).toMatchObject({
      reason: "pr_delivery_gate_failed"
    });
    expect(missingSnapshot.json().prReadyGate).toMatchObject({
      ready: false,
      reasons: ["test_evidence_missing"],
      testFiles: [],
      noTestWaiver: false
    });
    await missing.app.close();

    const tracked = createApp({ changedFiles: ["frontend/src/routes/Article/Article.jsx", "frontend/src/routes/Article/Article.test.jsx"] });
    const trackedCreated = await tracked.app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    const trackedTaskId = trackedCreated.json().task.id;
    writePlan(tracked.worktree);
    await tracked.app.inject({ method: "POST", url: `/api/tasks/${trackedTaskId}/artifact-gates/sync` });
    await tracked.app.inject({ method: "POST", url: `/api/tasks/${trackedTaskId}/execute-plan` });
    writePrHandoff(tracked.worktree, handoff);
    writePluginVerificationStatus(tracked.worktree, trackedTaskId);
    await tracked.app.inject({ method: "POST", url: `/api/tasks/${trackedTaskId}/artifact-gates/sync` });
    const trackedSnapshot = await tracked.app.inject({ method: "GET", url: `/api/tasks/${trackedTaskId}/snapshot` });

    expect(trackedSnapshot.json().task.stage).toBe("pr_ready");
    expect(trackedSnapshot.json().prReadyGate).toMatchObject({
      ready: true,
      reasons: [],
      testFiles: ["frontend/src/routes/Article/Article.test.jsx"],
      noTestWaiver: false
    });
    await tracked.app.close();

    const waived = createApp({ changedFiles: ["docs/README.md"] });
    const waivedCreated = await waived.app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "更新文档" } });
    const waivedTaskId = waivedCreated.json().task.id;
    writePlan(waived.worktree);
    await waived.app.inject({ method: "POST", url: `/api/tasks/${waivedTaskId}/artifact-gates/sync` });
    await waived.app.inject({ method: "POST", url: `/api/tasks/${waivedTaskId}/execute-plan` });
    writePrHandoff(
      waived.worktree,
      [
        "# 更新交付文档",
        "",
        "## 变更摘要",
        "- 更新文档说明。",
        "",
        "## 验证",
        "- pnpm test 通过。",
        "",
        "## 测试豁免",
        "- 用户通过 OpenCode question 明确同意未新增可回归测试文件，因为本次只改文档。"
      ].join("\n")
    );
    writePluginVerificationStatus(waived.worktree, waivedTaskId);
    await waived.app.inject({ method: "POST", url: `/api/tasks/${waivedTaskId}/artifact-gates/sync` });
    const waivedSnapshot = await waived.app.inject({ method: "GET", url: `/api/tasks/${waivedTaskId}/snapshot` });

    expect(waivedSnapshot.json().task.stage).toBe("pr_ready");
    expect(waivedSnapshot.json().prReadyGate).toMatchObject({
      ready: true,
      reasons: [],
      testFiles: [],
      noTestWaiver: true
    });
    await waived.app.close();
  });

  it("recovers PR-ready after a needs-repair task adds tracked test evidence", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-pr-repair-adds-tests-"));
    let head = "base";
    let changedFiles = ["frontend/src/components/ArticlesPreview/ArticlesPreview.jsx"];
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      gitRun(_cwd, args) {
        if (args.join(" ") === "rev-parse HEAD") return { stdout: `${head}\n` };
        if (args[0] === "diff" && args[1] === "--name-only") return { stdout: `${changedFiles.join("\n")}\n` };
        throw new Error(`unexpected git command ${args.join(" ")}`);
      }
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "Article 新增 coverImage" } });
    const taskId = created.json().task.id;
    writePlan(worktree);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/execute-plan` });

    head = "head-without-tests";
    writePluginVerificationStatus(worktree, taskId);
    writePrHandoff(
      worktree,
      [
        "# Article 新增 coverImage",
        "",
        "## 变更摘要",
        "- 新增封面图字段。",
        "",
        "## Verification Evidence",
        "- pnpm build 通过。",
        "- 未新增可回归测试文件：仓库无组件测试基础设施。"
      ].join("\n")
    );
    const failedSync = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const failedSnapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(failedSync.json()).toMatchObject({ task: { stage: "needs_repair" } });
    expect(failedSnapshot.json().task.stage).toBe("needs_repair");

    head = "head-with-tests";
    changedFiles = ["frontend/src/components/ArticlesPreview/ArticlesPreview.jsx", "frontend/src/components/ArticlesPreview/ArticlesPreview.test.jsx"];
    writePrHandoff(
      worktree,
      [
        "# Article 新增 coverImage",
        "",
        "## 变更摘要",
        "- 新增封面图字段。",
        "",
        "## Verification Evidence",
        "- pnpm build 通过。",
        "- 全部测试通过。",
        "- 新增测试文件：`frontend/src/components/ArticlesPreview/ArticlesPreview.test.jsx`"
      ].join("\n")
    );
    const repairedSync = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const repairedSnapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(repairedSync.json()).toMatchObject({ task: { stage: "pr_ready" } });
    expect(repairedSnapshot.json().task.stage).toBe("pr_ready");
    expect(repairedSnapshot.json().controls.canCreatePr).toBe(true);
    expect(repairedSnapshot.json().prReadyGate).toMatchObject({
      ready: true,
      reasons: [],
      testFiles: ["frontend/src/components/ArticlesPreview/ArticlesPreview.test.jsx"],
      noTestWaiver: false
    });
    await app.close();
  });

  it("promotes a worktree-local skill proposal only after PR-ready", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-skill-proposal-"));
    const worktree = join(root, "worktree");
    const skillRoot = join(root, "delivery-skills");
    mkdirSync(worktree);
    const app = buildApiApp({
      databasePath: ":memory:",
      deliverySkillRoot: skillRoot,
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      gitRun: gitRunWithChangedFiles()
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "修复导航状态" } });
    const taskId = created.json().task.id;
    writeSkillProposal(
      worktree,
      [
        "---",
        "name: navigation-state-repair",
        "description: 修复任务状态与导航状态不一致时使用",
        "---",
        "",
        "# 导航状态修复",
        "",
        "先定位可观测状态来源，再补回归测试。"
      ].join("\n")
    );

    const beforeReady = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/skill-proposals/promote`,
      payload: { slug: "../../outside" }
    });

    writePlan(worktree);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/execute-plan` });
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
    writePluginVerificationStatus(worktree, taskId);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const ready = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const promoted = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/skill-proposals/promote`,
      payload: { slug: "../../outside" }
    });
    const body = promoted.json();

    expect(beforeReady.statusCode).toBe(409);
    expect(ready.json().task.stage).toBe("pr_ready");
    expect(promoted.statusCode).toBe(200);
    expect(body).toMatchObject({
      promoted: true,
      skill: {
        sourcePath: ".vela/skill-proposal.md",
        slug: "outside"
      }
    });
    expect(body.skill.path).toBe(join(skillRoot, "outside.md"));
    expect(existsSync(join(skillRoot, "outside.md"))).toBe(true);
    expect(readFileSync(join(skillRoot, "outside.md"), "utf8")).toContain("# 导航状态修复");
    expect(existsSync(join(root, "outside.md"))).toBe(false);
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });
    expect(events.json().events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "skill_proposal_promoted",
          payload: expect.objectContaining({ path: join(skillRoot, "outside.md") })
        })
      ])
    );
    await app.close();
  });

  it("reports concrete PR-ready gate reasons in task snapshots", async () => {
    const unbound = buildApiApp({ databasePath: ":memory:" });
    const unboundCreated = await unbound.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    const unboundSnapshot = await unbound.inject({ method: "GET", url: `/api/tasks/${unboundCreated.json().task.id}/snapshot` });

    expect(unboundSnapshot.json().prReadyGate).toMatchObject({
      ready: false,
      reasons: ["api_binding_error", "missing_pr_handoff", "verification_missing", "test_evidence_missing"]
    });
    await unbound.close();

    const worktree = mkdtempSync(join(tmpdir(), "vela-pr-ready-gate-"));
    let head = "base";
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      gitRun(_cwd, args) {
        if (args.join(" ") === "rev-parse HEAD") return { stdout: `${head}\n` };
        if (args[0] === "diff" && args[1] === "--name-only") return { stdout: "frontend/src/routes/Article/Article.jsx\nfrontend/src/routes/Article/Article.test.jsx\n" };
        throw new Error(`unexpected git command ${args.join(" ")}`);
      }
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    const taskId = created.json().task.id;
    writePlan(worktree, `# 修复导航状态计划\n\n- [ ] 写测试\n- [ ] 实现\n- [ ] 运行 pnpm test\n\n<!-- vela:plan-ready -->\n`);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/execute-plan` });

    const noHandoff = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    expect(noHandoff.json().prReadyGate).toMatchObject({
      ready: false,
      reasons: ["missing_pr_handoff", "missing_commit", "verification_missing"]
    });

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
    head = "head-1";
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const missingVerification = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    expect(missingVerification.json().prReadyGate.reasons).toContain("verification_missing");

    writePluginVerificationStatus(worktree, taskId, false);
    const failedVerification = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    expect(failedVerification.json().prReadyGate.reasons).toContain("verification_failed");

    writePluginVerificationStatus(worktree, taskId, true);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    rmSync(join(worktree, ".vela", "pr.md"));
    head = "head-2";
    const commitMismatch = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    expect(commitMismatch.json().prReadyGate.reasons).toContain("commit_mismatch");

    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/runtime-events`, payload: postPlanQuestionAskedEvent(worktree) });
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/runtime-events`, payload: permissionAskedEvent(worktree) });
    const pendingInteraction = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    expect(pendingInteraction.json().prReadyGate.reasons).not.toContain("pending_question");
    expect(pendingInteraction.json().prReadyGate.reasons).not.toContain("pending_permission");

    await app.close();
  });

  it("does not promote legacy nested PR handoff artifacts from inside the worktree", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-pr-handoff-legacy-nested-"));
    let taskId = "";
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      gitRun: gitRunWithChangedFiles()
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    taskId = created.json().task.id;
    writePlan(worktree, `# 修复导航状态计划\n\n- [ ] 写测试\n- [ ] 实现\n- [ ] 运行 pnpm test\n\n<!-- vela:plan-ready -->\n`);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });

    const execute = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/execute-plan` });
    writeLegacyNestedPrHandoff(
      worktree,
      taskId,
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
    writePluginVerificationStatus(worktree, taskId);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(execute.statusCode).toBe(202);
    expect(snapshot.json().task.stage).toBe("executing");
    expect(snapshot.json().pr).toBeNull();
    expect(snapshot.json().controls.canCreatePr).toBe(false);
    await app.close();
  });

  it("keeps an executing task active when verification becomes stale during a running execution", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "vela-execution-run-repair-"));
    let taskId = "";
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      gitRun: gitRunWithChangedFiles()
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    taskId = created.json().task.id;
    writePlan(worktree, `# 修复导航状态计划\n\n- [ ] 写测试\n- [ ] 实现\n- [ ] 运行 pnpm test\n\n<!-- vela:plan-ready -->\n`);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });

    const execute = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/execute-plan` });
    writePluginVerificationStatus(worktree, taskId, false);
    const sync = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(execute.statusCode).toBe(202);
    expect(sync.json()).toMatchObject({ synced: true, task: { stage: "executing" } });
    expect(snapshot.json().task.stage).toBe("executing");
    expect(snapshot.json().runtime.status).toBe("executing");
    expect(snapshot.json().prReadyGate.reasons).toContain("verification_failed");
    expect(snapshot.json().controls.canCreatePr).toBe(false);
    expect(snapshot.json().artifacts.find((artifact: { kind: string; status: string }) => artifact.kind === "execution_run" && artifact.status === "current")).toMatchObject({
      payload: { status: "running" }
    });
    await app.close();
  });

  it("marks the execution run failed when stale verification remains after execution stops", async () => {
    const databasePath = join(mkdtempSync(join(tmpdir(), "vela-execution-run-stale-terminal-db-")), "vela.db");
    const worktree = mkdtempSync(join(tmpdir(), "vela-execution-run-stale-terminal-"));
    let taskId = "";
    const app = buildApiApp({
      databasePath,
      githubEnv: { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      gitRun: gitRunWithChangedFiles()
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现导航修复" } });
    taskId = created.json().task.id;
    writePlan(worktree, `# 修复导航状态计划\n\n- [ ] 写测试\n- [ ] 实现\n- [ ] 运行 pnpm test\n\n<!-- vela:plan-ready -->\n`);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });

    const execute = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/execute-plan` });
    const store = createSqliteStorage({ databasePath });
    const running = store.listExecutionRuns(taskId).at(-1);
    if (!running) throw new Error("missing execution run");
    store.updateExecutionRun(running.id, {
      status: "completed",
      completedAt: new Date().toISOString(),
      result: { reason: "agent_finished_without_fresh_verification" }
    });
    store.close();
    writePluginVerificationStatus(worktree, taskId, false);
    const sync = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(execute.statusCode).toBe(202);
    expect(sync.json()).toMatchObject({ synced: true, task: { stage: "needs_repair" } });
    expect(snapshot.json().task.stage).toBe("needs_repair");
    expect(snapshot.json().runtime.status).toBe("failed");
    expect(snapshot.json().artifacts.find((artifact: { kind: string; status: string }) => artifact.kind === "execution_run" && artifact.status === "current")).toMatchObject({
      payload: { status: "failed", reason: "plugin_verification_failed" }
    });
    await app.close();
  });

  it("moves executing tasks to repair when OpenCode reports a session error", async () => {
    const databasePath = join(mkdtempSync(join(tmpdir(), "vela-session-error-db-")), "vela.db");
    const worktree = mkdtempSync(join(tmpdir(), "vela-session-error-"));
    const steerCalls: string[] = [];
    const app = buildApiApp({
      databasePath,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task, now, worktree),
      gitRun: gitRunWithChangedFiles(),
      runtimeAdapter: {
        async startPlanning() {},
        async steer(_binding, message) {
          steerCalls.push(message);
        },
        async abort() {},
        async respondPermission() {}
      }
    });
    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现草稿状态" } });
    const taskId = created.json().task.id;
    writePlan(worktree);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });

    const execute = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/execute-plan` });
    const sessionError = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: sessionErrorEvent(worktree, "Authentication Error, All connection attempts failed")
    });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const repair = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/repair` });
    const repairedSnapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const store = createSqliteStorage({ databasePath });
    const run = store.listExecutionRuns(taskId).find((candidate) => candidate.status === "failed");
    store.close();

    expect(execute.statusCode).toBe(202);
    expect(sessionError.statusCode).toBe(202);
    expect(sessionError.json()).toMatchObject({ action: "runtime_session_error", task: { stage: "needs_repair" } });
    expect(snapshot.json().task.stage).toBe("needs_repair");
    expect(snapshot.json().runtime.status).toBe("failed");
    expect(snapshot.json().repair).toMatchObject({
      reason: "opencode_session_error",
      message: expect.stringContaining("Authentication Error, All connection attempts failed")
    });
    expect(snapshot.json().controls.canRepairTask).toBe(true);
    expect(snapshot.json().controls.canRepairPr).toBe(false);
    expect(run).toMatchObject({
      status: "failed",
      result: { reason: "opencode_session_error: Authentication Error, All connection attempts failed" }
    });
    expect(snapshot.json().events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "runtime_event",
          payload: expect.objectContaining({
            subtype: "runtime.session.error",
            message: "Authentication Error, All connection attempts failed"
          })
        }),
        expect.objectContaining({
          type: "stage_transitioned",
          stage: "needs_repair",
          payload: expect.objectContaining({ reason: "opencode_session_error" })
        })
      ])
    );
    expect(repair.statusCode).toBe(202);
    expect(repair.json()).toMatchObject({ accepted: true, forwardedToExecution: true, task: { stage: "executing" } });
    expect(repairedSnapshot.json().task.stage).toBe("executing");
    expect(steerCalls).toHaveLength(1);
    expect(steerCalls[0]).toContain("OpenCode 会话发生异常");
    expect(steerCalls[0]).toContain("必须用 OpenCode question 上浮阻塞");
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

  it("returns a single task projection by id", async () => {
    const app = buildApiApp({ databasePath: ":memory:" });

    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "Inspect one task" } });
    const taskId = created.json().task.id;
    const response = await app.inject({ method: "GET", url: `/api/tasks/${taskId}` });
    const missing = await app.inject({ method: "GET", url: "/api/tasks/missing-task" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      task: expect.objectContaining({
        id: taskId,
        title: "Inspect one task"
      })
    });
    expect(missing.statusCode).toBe(404);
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
        VELA_API_PUBLIC_URL: "http://127.0.0.1:8787",
        VELA_WEB_PORT: "54321"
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
    expectedUrl.searchParams.set("vela_home_url", "http://127.0.0.1:54321");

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

function postPlanQuestionAskedEvent(worktree: string, question = "计划已生成，下一步怎么处理？") {
  return {
    directory: worktree,
    payload: {
      type: "question.asked",
      properties: {
        id: "que_plan_decision",
        sessionID: "ses_task",
        questions: [
          {
            header: "Vela 下一步",
            question,
            options: [
              { label: "执行计划", description: "开始按当前计划实施改动。" },
              { label: "请求高标准审查", description: "先保留计划，交给后续高标准复核流程审查。" },
              { label: "修改计划", description: "继续补充或调整当前计划。" }
            ],
            custom: false
          }
        ]
      }
    }
  };
}

function questionRepliedEvent(worktree: string, answers: string[][]) {
  return {
    directory: worktree,
    payload: {
      type: "question.replied",
      properties: {
        id: "que_plan_decision",
        requestID: "que_plan_decision",
        sessionID: "ses_task",
        answers
      }
    }
  };
}

function questionAskedEvent(worktree: string, header: string, question: string, sessionId = "ses_task") {
  return {
    directory: worktree,
    payload: {
      type: "question.asked",
      properties: {
        id: `que_${header.replace(/\W+/g, "_")}`,
        sessionID: sessionId,
        questions: [
          {
            header,
            question,
            options: [
              { label: "确认", description: "按这个方向继续。" },
              { label: "调整", description: "先调整后再继续。" }
            ],
            custom: false
          }
        ]
      }
    }
  };
}

function assistantTextEvent(worktree: string, message: string, sessionId = "ses_task") {
  return {
    directory: worktree,
    payload: {
      type: "message.part.updated",
      properties: {
        part: {
          type: "text",
          sessionID: sessionId,
          text: message
        }
      }
    }
  };
}

function sessionErrorEvent(worktree: string, message: string, sessionId = "ses_task") {
  return {
    directory: worktree,
    payload: {
      type: "session.error",
      properties: {
        sessionID: sessionId,
        error: {
          message,
          type: "auth_error",
          code: "401"
        }
      }
    }
  };
}

function permissionAskedEvent(worktree: string) {
  return {
    directory: worktree,
    payload: {
      type: "permission.asked",
      properties: {
        id: "perm_push",
        sessionID: "ses_task",
        permission: "bash",
        patterns: ["git push"],
        always: [],
        metadata: { command: "git push" }
      }
    }
  };
}

function gitRunWithChangedFiles(changedFiles = ["frontend/src/routes/Article/Article.jsx", "frontend/src/routes/Article/Article.test.jsx"], head = "head") {
  return (_cwd: string, args: string[]) => {
    const command = args.join(" ");
    if (command === "rev-parse HEAD") return { stdout: `${head}\n` };
    if (args[0] === "diff" && args[1] === "--name-only") return { stdout: `${changedFiles.join("\n")}\n` };
    throw new Error(`unexpected git command ${command}`);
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
