import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApiApp } from "../src/index.js";
import {
  apiOptionsFromEnv,
  createPrProviderFromEnv,
  databasePathFromEnv,
  renderRuntimeStatusReport,
  runtimeBinderFromEnv,
  runtimeStatusFromEnv,
  startApiServer
} from "../src/server.js";

describe("API server environment", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("builds product API options without requiring an OpenCode worktree configuration", () => {
    const options = apiOptionsFromEnv({
      VELA_DATABASE_PATH: ":memory:",
      VELA_CLARIFICATION_GATE: "0"
    });

    expect(options.databasePath).toBe(":memory:");
    expect(options.clarificationGate).toBe(false);
    expect(options.bindRuntime).toBeUndefined();
  });

  it("marks runtime-required API options from environment", () => {
    const options = apiOptionsFromEnv({
      VELA_DATABASE_PATH: ":memory:",
      VELA_REQUIRE_RUNTIME: "1"
    });

    expect(options.requireRuntime).toBe(true);
  });

  it("summarizes runtime readiness from server environment", () => {
    expect(runtimeStatusFromEnv({ VELA_DATABASE_PATH: ":memory:" })).toMatchObject({
      mode: "chat_only",
      requireRuntime: false,
      sandboxRepoConfigured: false,
      opencodeServerConfigured: false,
      runtimeAdapterConfigured: false,
      missing: []
    });

    expect(
      runtimeStatusFromEnv({
        VELA_DATABASE_PATH: ":memory:",
        VELA_REQUIRE_RUNTIME: "1"
      })
    ).toMatchObject({
      mode: "misconfigured",
      requireRuntime: true,
      sandboxRepoConfigured: false,
      opencodeServerConfigured: false,
      runtimeAdapterConfigured: false,
      missing: ["VELA_SANDBOX_REPO_PATH", "VELA_OPENCODE_SERVER_URL"]
    });

    const ready = runtimeStatusFromEnv({
      VELA_DATABASE_PATH: ":memory:",
      VELA_REQUIRE_RUNTIME: "1",
      VELA_SANDBOX_REPO_PATH: "/repo/conduit",
      VELA_WORKTREE_ROOT: ".custom-worktrees",
      VELA_OPENCODE_PROFILE_ROOT: ".opencode/vela",
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4096"
    });

    expect(ready).toMatchObject({
      mode: "full_runtime",
      requireRuntime: true,
      sandboxRepoConfigured: true,
      opencodeServerConfigured: true,
      runtimeAdapterConfigured: true,
      sandboxRepoPath: "/repo/conduit",
      taskWorktreeRoot: ".custom-worktrees",
      taskArtifactRoot: ".vela",
      opencodeProfileRoot: ".opencode/vela",
      opencodeServerUrl: "http://127.0.0.1:4096",
      missing: []
    });
    expect(renderRuntimeStatusReport(ready)).toContain("Runtime mode: FULL END-TO-END");
    expect(renderRuntimeStatusReport(ready)).toContain("Sandbox repo: /repo/conduit");
    expect(renderRuntimeStatusReport(ready)).toContain("Task worktree root: .custom-worktrees");
    expect(renderRuntimeStatusReport(ready)).toContain("Task artifact root: .vela");
    expect(renderRuntimeStatusReport(ready)).toContain("OpenCode profile root: .opencode/vela");
    expect(renderRuntimeStatusReport(ready)).toContain("OpenCode server: http://127.0.0.1:4096");

    const readyWithoutRequireFlag = runtimeStatusFromEnv({
      VELA_DATABASE_PATH: ":memory:",
      VELA_SANDBOX_REPO_PATH: "/repo/conduit",
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4096"
    });

    expect(readyWithoutRequireFlag).toMatchObject({
      mode: "full_runtime",
      requireRuntime: false,
      sandboxRepoConfigured: true,
      opencodeServerConfigured: true,
      runtimeAdapterConfigured: true,
      taskWorktreeRoot: ".vela-worktrees",
      opencodeProfileRoot: ".opencode/vela"
    });
  });

  it("fails closed and reports missing cloud runtime inputs", () => {
    const status = runtimeStatusFromEnv({
      VELA_RUNTIME_MODE: "cloud-single-tenant",
      VELA_DATABASE_PATH: ":memory:"
    });

    expect(status).toMatchObject({
      deploymentMode: "cloud-single-tenant",
      ready: false,
      mode: "misconfigured",
      requireRuntime: true,
      checks: {
        publicUrls: { ok: false, reason: "missing" },
        allowedOrigins: { ok: false, reason: "missing" },
        opencodeServer: { ok: false, reason: "missing" }
      }
    });
    expect(status.missing).toEqual(
      expect.arrayContaining([
        "VELA_API_PUBLIC_URL",
        "VELA_WEB_PUBLIC_URL",
        "VELA_OPENCODE_PUBLIC_URL",
        "VELA_ALLOWED_ORIGINS",
        "VELA_DATABASE_PATH",
        "VELA_SANDBOX_REPO_PATH",
        "VELA_OPENCODE_SERVER_URL"
      ])
    );
  });

  it("reports cloud readiness without requiring host gh config when PR creation is disabled", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-cloud-ready-"));
    mkdirSync(join(root, "runtime"));
    mkdirSync(join(root, "worktrees"));
    mkdirSync(join(root, "artifacts"));
    mkdirSync(join(root, "opencode-profile"));
    const status = runtimeStatusFromEnv({
      VELA_RUNTIME_MODE: "cloud-single-tenant",
      VELA_DATABASE_PATH: join(root, "runtime", "vela.db"),
      VELA_SANDBOX_REPO_PATH: root,
      VELA_WORKTREE_ROOT: join(root, "worktrees"),
      VELA_TASK_ARTIFACT_ROOT: join(root, "artifacts"),
      VELA_OPENCODE_PROFILE_ROOT: join(root, "opencode-profile"),
      VELA_OPENCODE_SERVER_URL: "http://opencode.internal:4096",
      VELA_OPENCODE_SERVER_PUBLIC_URL: "https://vela.example.com/opencode-server",
      VELA_API_PUBLIC_URL: "https://vela.example.com",
      VELA_WEB_PUBLIC_URL: "https://vela.example.com",
      VELA_OPENCODE_PUBLIC_URL: "https://opencode.example.com",
      VELA_ALLOWED_ORIGINS: "https://vela.example.com",
      VELA_GITHUB_PR_PROVIDER: "disabled"
    });

    expect(status).toMatchObject({
      deploymentMode: "cloud-single-tenant",
      ready: true,
      mode: "full_runtime",
      opencodeServerUrl: "http://opencode.internal:4096",
      opencodeServerPublicUrl: "https://vela.example.com/opencode-server",
      checks: {
        database: { ok: true },
        sandboxRepo: { ok: true },
        worktreeRoot: { ok: true },
        artifactRoot: { ok: true },
        opencodeProfileRoot: { ok: true },
        opencodeServer: { ok: true, mode: "configured" },
        publicUrls: { ok: true },
        allowedOrigins: { ok: true },
        prProvider: { ok: true, mode: "disabled" }
      },
      allowedOrigins: ["https://vela.example.com"]
    });
    expect(JSON.stringify(status)).not.toContain("TOKEN");
  });

  it("blocks task creation when cloud runtime preflight is not ready", async () => {
    const app = buildApiApp(
      apiOptionsFromEnv({
        VELA_RUNTIME_MODE: "cloud-single-tenant",
        VELA_DATABASE_PATH: ":memory:"
      })
    );

    const response = await app.inject({ method: "POST", url: "/api/tasks", payload: { requirement: "实现云部署预检" } });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: "RUNTIME_NOT_CONFIGURED" });
    await app.close();
  });

  it("allows only configured origins in cloud CORS mode", async () => {
    const app = buildApiApp(
      apiOptionsFromEnv({
        VELA_RUNTIME_MODE: "cloud-single-tenant",
        VELA_DATABASE_PATH: ":memory:",
        VELA_ALLOWED_ORIGINS: "https://vela.example.com"
      })
    );

    const allowed = await app.inject({
      method: "OPTIONS",
      url: "/api/runtime/status",
      headers: { origin: "https://vela.example.com" }
    });
    const blocked = await app.inject({
      method: "OPTIONS",
      url: "/api/runtime/status",
      headers: { origin: "https://evil.example.com" }
    });

    expect(allowed.headers["access-control-allow-origin"]).toBe("https://vela.example.com");
    expect(blocked.headers["access-control-allow-origin"]).toBeUndefined();
    await app.close();
  });

  it("accepts either VELA_DATABASE_PATH or file-style VELA_DATABASE_URL", () => {
    expect(databasePathFromEnv({ VELA_DATABASE_PATH: ".vela/direct.db", VELA_DATABASE_URL: "file:./ignored.db" })).toBe(
      ".vela/direct.db"
    );
    expect(databasePathFromEnv({ VELA_DATABASE_URL: "file:./.vela/from-url.db" })).toBe("./.vela/from-url.db");
  });

  it("defaults to the repository-local Vela database instead of the process cwd", () => {
    const databasePath = databasePathFromEnv({});

    expect(isAbsolute(databasePath)).toBe(true);
    expect(databasePath.endsWith("/.vela/runtime/vela.db")).toBe(true);
    expect(databasePath).not.toContain("/apps/api/.vela/");
  });

  it("creates a ready runtime binding from repo/worktree/OpenCode env without exposing fake acceptance adapters", () => {
    const { root, repo } = createGitFixture();
    const worktrees = join(root, "worktrees");

    const bindRuntime = runtimeBinderFromEnv({
      VELA_SANDBOX_REPO_PATH: repo,
      VELA_WORKTREE_ROOT: worktrees,
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4097"
    });

    const binding = bindRuntime?.({
      task: {
        id: "task-1",
        title: "Task 1",
        stage: "created",
        createdAt: "2026-05-22T00:00:00.000Z",
        updatedAt: "2026-05-22T00:00:00.000Z"
      },
      requirement: "change article page",
      now: "2026-05-22T00:00:01.000Z"
    });

    expect(binding?.runtime.status).toBe("ready");
    expect(binding?.runtime.primarySessionRef.rawId).toBe("pending-task-1");
    expect(binding?.runtime.primarySessionRef.serverUrl).toBe("http://127.0.0.1:4097");
    expect(binding?.worktree.branch).toBe("vela/task-1");
    expect(binding?.worktree.path).toContain(worktrees);
  });

  it("creates a runtime binding when only the sandbox repo path is configured", () => {
    const { root, repo } = createGitFixture();
    const taskId = `task-default-root-${root.split("-").at(-1)}`;

    const bindRuntime = runtimeBinderFromEnv({
      VELA_SANDBOX_REPO_PATH: repo,
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4097"
    });

    const binding = bindRuntime?.({
      task: {
        id: taskId,
        title: "Task default root",
        stage: "created",
        createdAt: "2026-05-22T00:00:00.000Z",
        updatedAt: "2026-05-22T00:00:00.000Z"
      },
      requirement: "change article page",
      now: "2026-05-22T00:00:01.000Z"
    });

    expect(binding?.runtime.status).toBe("ready");
    expect(binding?.worktree.path).toContain(`.vela-worktrees/${taskId}`);
    expect(binding?.worktree.branch).toBe(`vela/${taskId}`);
  });

  it("creates a GitHub PR provider from env that pushes the task branch before gh pr create", async () => {
    const gitCalls: Array<{ cwd: string; args: string[] }> = [];
    const ghCalls: Array<{ cwd: string; args: string[] }> = [];
    const provider = createPrProviderFromEnv(
      {
        VELA_GITHUB_OWNER: "Disaster-Terminator",
        VELA_GITHUB_REPO: "conduit-realworld-example-app",
        VELA_GITHUB_BASE_BRANCH: "main",
        VELA_GITHUB_REMOTE: "origin"
      },
      {
        gitRun(cwd, args) {
          gitCalls.push({ cwd, args });
          if (args.join(" ") === "remote get-url origin") {
            return { stdout: "https://github.com/Disaster-Terminator/conduit-realworld-example-app.git\n" };
          }
          return { stdout: "" };
        },
        ghRun(cwd, args) {
          ghCalls.push({ cwd, args });
          return { stdout: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/12\n" };
        }
      }
    );
    const binding = runtimeBindingForControl("task-1", "http://127.0.0.1:4097");

    const artifact = await provider?.({
      task: {
        id: "task-1",
        title: "实现文章阅读信息",
        stage: "pr_ready",
        createdAt: "2026-05-24T00:00:00.000Z",
        updatedAt: "2026-05-24T00:00:00.000Z"
      },
      binding,
      prHandoff: {
        schemaVersion: "vela.pr_handoff.v2",
        taskId: "task-1",
        prTitle: "feat(article): display reading metadata",
        prBody: "## 概要\n- 增加文章阅读信息",
        handoffMarkdown: "# PR 交接：实现文章阅读信息\n\n## 任务上下文\n- Vela task id: task-1",
        headBranch: "vela/task-1",
        commitSha: "head",
        verificationSummary: "pnpm test: passed"
      },
      changeArtifact: {
        schemaVersion: "vela.change.v1",
        baseSha: "base",
        headSha: "head",
        filesChanged: [],
        diffSummary: "",
        patch: "",
        forbiddenFilesTouched: [],
        riskFlags: [],
        auditStatus: "passed"
      },
      verifyReport: {
        schemaVersion: "vela.verify.v1",
        commands: [],
        status: "passed"
      },
      request: {}
    });

    expect(gitCalls).toEqual([{ cwd: "/tmp/vela/task-1", args: ["push", "origin", "vela/task-1"] }]);
    expect(ghCalls[0]).toEqual({
      cwd: "/tmp/vela/task-1",
      args: [
        "pr",
        "create",
        "--repo",
        "Disaster-Terminator/conduit-realworld-example-app",
        "--head",
        "vela/task-1",
        "--base",
        "main",
        "--title",
        "feat(article): display reading metadata",
        "--body",
        "## 概要\n- 增加文章阅读信息"
      ]
    });
    expect(artifact).toMatchObject({
      branch: "vela/task-1",
      commitSha: "head",
      url: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/12"
    });
  });

  it("wires the GitHub PR provider into API options when PR env is configured", () => {
    const options = apiOptionsFromEnv({
      VELA_DATABASE_PATH: ":memory:",
      VELA_GITHUB_OWNER: "Disaster-Terminator",
      VELA_GITHUB_REPO: "conduit-realworld-example-app"
    });

    expect(options.createPr).toBeDefined();
  });

  it("creates a GitHub PR through token provider without invoking gh", async () => {
    const gitCalls: Array<{ cwd: string; args: string[] }> = [];
    const ghCalls: Array<{ cwd: string; args: string[] }> = [];
    const fetchCalls: Array<{ url: string; method: string; authorization: string | null; body: unknown }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const request = new Request(url, init);
        fetchCalls.push({
          url: request.url,
          method: request.method,
          authorization: request.headers.get("authorization"),
          body: JSON.parse(String(init?.body ?? "{}"))
        });
        return new Response(JSON.stringify({ number: 14, html_url: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/14" }), {
          status: 201,
          headers: { "content-type": "application/json" }
        });
      })
    );
    const provider = createPrProviderFromEnv(
      {
        VELA_GITHUB_PR_PROVIDER: "token",
        VELA_GITHUB_TOKEN: "gh-secret",
        VELA_GITHUB_OWNER: "Disaster-Terminator",
        VELA_GITHUB_REPO: "conduit-realworld-example-app",
        VELA_GITHUB_BASE_BRANCH: "main"
      },
      {
        gitRun(cwd, args) {
          gitCalls.push({ cwd, args });
          return { stdout: "" };
        },
        ghRun(cwd, args) {
          ghCalls.push({ cwd, args });
          return { stdout: "" };
        }
      }
    );
    const binding = runtimeBindingForControl("task-1", "http://127.0.0.1:4097");

    const artifact = await provider?.({
      task: {
        id: "task-1",
        title: "实现文章阅读信息",
        stage: "pr_ready",
        createdAt: "2026-05-24T00:00:00.000Z",
        updatedAt: "2026-05-24T00:00:00.000Z"
      },
      binding,
      prHandoff: {
        schemaVersion: "vela.pr_handoff.v1",
        taskId: "task-1",
        title: "实现文章阅读信息",
        body: "## 概要\n- 增加文章阅读信息",
        headBranch: "vela/task-1",
        commitSha: "head",
        verificationSummary: "pnpm test: passed"
      },
      changeArtifact: {
        schemaVersion: "vela.change.v1",
        baseSha: "base",
        headSha: "head",
        filesChanged: [],
        diffSummary: "",
        patch: "",
        forbiddenFilesTouched: [],
        riskFlags: [],
        auditStatus: "passed"
      },
      verifyReport: {
        schemaVersion: "vela.verify.v1",
        commands: [],
        status: "passed"
      },
      request: {}
    });

    expect(gitCalls).toEqual([{ cwd: "/tmp/vela/task-1", args: ["push", "origin", "vela/task-1"] }]);
    expect(ghCalls).toEqual([]);
    expect(fetchCalls).toEqual([
      {
        url: "https://api.github.com/repos/Disaster-Terminator/conduit-realworld-example-app/pulls",
        method: "POST",
        authorization: "Bearer gh-secret",
        body: {
          head: "vela/task-1",
          base: "main",
          title: "实现文章阅读信息",
          body: "## 概要\n- 增加文章阅读信息"
        }
      }
    ]);
    expect(JSON.stringify(artifact)).not.toContain("gh-secret");
    expect(artifact).toMatchObject({
      provider: "github",
      branch: "vela/task-1",
      commitSha: "head",
      url: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/14"
    });
  });

  it("wires the gh CLI PR provider when only the provider flag is configured", async () => {
    const gitCalls: Array<{ cwd: string; args: string[] }> = [];
    const ghCalls: Array<{ cwd: string; args: string[] }> = [];
    const provider = createPrProviderFromEnv(
      {
        VELA_GITHUB_PR_PROVIDER: "gh"
      },
      {
        gitRun(cwd, args) {
          gitCalls.push({ cwd, args });
          if (args.join(" ") === "remote get-url origin") {
            return { stdout: "https://github.com/Disaster-Terminator/conduit-realworld-example-app.git\n" };
          }
          return { stdout: "" };
        },
        ghRun(cwd, args) {
          ghCalls.push({ cwd, args });
          return { stdout: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/13\n" };
        }
      }
    );
    const binding = runtimeBindingForControl("task-1", "http://127.0.0.1:4097");

    const artifact = await provider?.({
      task: {
        id: "task-1",
        title: "实现文章阅读信息",
        stage: "pr_ready",
        createdAt: "2026-05-24T00:00:00.000Z",
        updatedAt: "2026-05-24T00:00:00.000Z"
      },
      binding,
      prHandoff: {
        schemaVersion: "vela.pr_handoff.v1",
        taskId: "task-1",
        title: "实现文章阅读信息",
        body: "## 概要\n- 增加文章阅读信息",
        headBranch: "vela/task-1",
        commitSha: "head",
        verificationSummary: "pnpm test: passed"
      },
      changeArtifact: {
        schemaVersion: "vela.change.v1",
        baseSha: "base",
        headSha: "head",
        filesChanged: [],
        diffSummary: "",
        patch: "",
        forbiddenFilesTouched: [],
        riskFlags: [],
        auditStatus: "passed"
      },
      verifyReport: {
        schemaVersion: "vela.verify.v1",
        commands: [],
        status: "passed"
      },
      request: {}
    });

    expect(gitCalls).toEqual([
      { cwd: "/tmp/vela/task-1", args: ["remote", "get-url", "origin"] },
      { cwd: "/tmp/vela/task-1", args: ["push", "origin", "vela/task-1"] }
    ]);
    expect(ghCalls[0]?.args).toEqual([
      "pr",
      "create",
      "--repo",
      "Disaster-Terminator/conduit-realworld-example-app",
      "--head",
      "vela/task-1",
      "--base",
      "main",
      "--title",
      "实现文章阅读信息",
      "--body",
      "## 概要\n- 增加文章阅读信息"
    ]);
    expect(artifact).toMatchObject({
      owner: "Disaster-Terminator",
      repo: "conduit-realworld-example-app",
      branch: "vela/task-1",
      commitSha: "head",
      url: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/13"
    });
  });

  it("creates a default OpenCode runtime adapter from env for steering, abort, and permission replies", async () => {
    const requests: Array<{ url: string; method?: string; body?: string; directory?: string | null }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const request = new Request(url, init);
        requests.push({
          url: request.url,
          method: request.method,
          body: typeof init?.body === "string" ? init.body : undefined,
          directory: request.headers.get("x-opencode-directory")
        });
        return new Response(JSON.stringify(true), { status: 200, headers: { "content-type": "application/json" } });
      })
    );

    const options = apiOptionsFromEnv({
      VELA_DATABASE_PATH: ":memory:",
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4097",
      VELA_OPENCODE_MODEL: "litellm-cloud/openai/deepseek-v4-flash",
      VELA_OPENCODE_PROMPT_VERIFY_TIMEOUT_MS: "0"
    });
    const binding = runtimeBindingForControl("task-1", "http://127.0.0.1:4097");

    await options.runtimeAdapter?.steer(binding, "保留正文下方位置");
    const aborted = await options.runtimeAdapter?.abort(binding);
    await options.runtimeAdapter?.respondPermission(binding, "perm_backend_1", { reply: "once" });
    await options.runtimeAdapter?.respondQuestion?.(binding, "que_backend_1", [["Article"]]);

    expect(aborted).toBe(true);
    expect(requests).toEqual([
      {
        url: `http://127.0.0.1:4097/api/session/ses_primary/prompt?directory=${encodeURIComponent(binding.worktree.path)}`,
        method: "POST",
        body: JSON.stringify({ prompt: { text: "保留正文下方位置" }, delivery: "deferred" }),
        directory: encodeURIComponent(binding.worktree.path)
      },
      {
        url: "http://127.0.0.1:4097/session/ses_primary/abort",
        method: "POST",
        body: undefined,
        directory: encodeURIComponent(binding.worktree.path)
      },
      {
        url: `http://127.0.0.1:4097/permission/perm_backend_1/reply?directory=${encodeURIComponent(binding.worktree.path)}`,
        method: "POST",
        body: JSON.stringify({ reply: "once" }),
        directory: null
      },
      {
        url: `http://127.0.0.1:4097/question/que_backend_1/reply?directory=${encodeURIComponent(binding.worktree.path)}`,
        method: "POST",
        body: JSON.stringify({ answers: [["Article"]] }),
        directory: null
      }
    ]);
  });

  it("starts the single-agent workflow in the bound OpenCode primary session", async () => {
    const requests: Array<{ url: string; method: string; body?: string; directory?: string | null }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const request = new Request(url, init);
        requests.push({
          url: request.url,
          method: request.method,
          body: typeof init?.body === "string" ? init.body : undefined,
          directory: request.headers.get("x-opencode-directory")
        });
        return new Response(null, { status: 204 });
      })
    );

    const options = apiOptionsFromEnv({
      VELA_DATABASE_PATH: ":memory:",
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4097",
      VELA_OPENCODE_MODEL: "litellm-cloud/openai/deepseek-v4-flash",
      VELA_OPENCODE_PROMPT_VERIFY_TIMEOUT_MS: "0"
    });
    const binding = runtimeBindingForControl("task-1", "http://127.0.0.1:4097");

    const planned = await options.runtimeAdapter?.startPlanning?.(binding, {
      task: {
        id: "task-1",
        title: "全量审查这个作业",
        stage: "planning",
        createdAt: "2026-05-24T00:00:00.000Z",
        updatedAt: "2026-05-24T00:00:00.000Z"
      },
      requirement: "全量审查这个作业"
    });

    expect(planned?.primarySessionRef?.rawId).toBe("ses_primary");
    const promptRequests = requests.filter((request) => request.url.includes("/prompt_async"));
    expect(promptRequests).toHaveLength(1);
    expect(promptRequests[0]?.url).toBe("http://127.0.0.1:4097/session/ses_primary/prompt_async");
    expect(promptRequests[0]?.directory).toBe(encodeURIComponent(binding.worktree.path));
    const body = JSON.parse(promptRequests[0]?.body ?? "{}") as {
      model?: { providerID?: string; modelID?: string };
      system?: string;
      agent?: string;
      parts?: Array<{ text?: string }>;
    };
    expect(body.model).toEqual({ providerID: "litellm-cloud", modelID: "openai/deepseek-v4-flash" });
    expect(body.system).toBeUndefined();
    expect(body.agent).toBe("vela-pilot");
    expect(body.parts?.[0]?.text).toContain("全量审查这个作业");
    expect(body.parts?.[0]?.text).toContain("Vela Pilot 任务契约");
    expect(body.parts?.[0]?.text).toContain("Vela task id: task-1");
    expect(body.parts?.[0]?.text).toContain("当前阶段: planning");
    expect(body.parts?.[0]?.text).toContain("当前 OpenCode cwd 是任务仓库 worktree");
    expect(body.parts?.[0]?.text).toContain("必须写入的计划文件，相对 cwd: .vela/plan.md");
    expect(body.parts?.[0]?.text).toContain("只使用相对路径 `.vela/plan.md` 写计划");
    expect(body.parts?.[0]?.text).toContain("不要使用绝对路径");
    expect(body.parts?.[0]?.text).toContain("不要创建嵌套 `.vela/tasks/<taskId>` artifact 目录");
    expect(body.parts?.[0]?.text).not.toContain(binding.worktree.path);
    expect(body.parts?.[0]?.text).toContain("规划阶段唯一可推进结果");
    expect(body.parts?.[0]?.text).toContain("如果需求仍有会改变产品语义、用户可见行为、公开契约或验收的歧义，必须调用 OpenCode 原生 `question` 工具");
    expect(body.parts?.[0]?.text).toContain("如果不需要提问，必须创建或更新 `.vela/plan.md`");
    expect(body.parts?.[0]?.text).toContain("不要只在 assistant 回复中输出计划");
    expect(body.parts?.[0]?.text).toContain("澄清审计必须说明");
    expect(body.parts?.[0]?.text).toContain("不要问是否写计划");
    expect(body.parts?.[0]?.text).toContain("调用计划后置 `question` 前必须确认 `.vela/plan.md` 已包含 `<!-- vela:plan-ready -->`");
    expect(body.parts?.[0]?.text).toContain("提问必须面向 PM");
    expect(body.parts?.[0]?.text).toContain("产品语义、验收标准、政策取舍");
    expect(body.parts?.[0]?.text).toContain("提问前先做 owner check");
    expect(body.parts?.[0]?.text).toContain("agent 拥有的实现决策必须按仓库约束推断");
    expect(body.parts?.[0]?.text).toContain("不要问 PM 选择后端路由名");
    expect(body.parts?.[0]?.text).toContain("不要问“POST/DELETE 还是 toggle 端点”");
    expect(body.parts?.[0]?.text).toContain("点赞 API 路由风格");
    expect(body.parts?.[0]?.text).toContain("数据库/表/字段/迁移形状");
    expect(body.parts?.[0]?.text).toContain("controller/model/service 组织或测试实现方式");
    expect(body.parts?.[0]?.text).toContain("工程决策由 agent 根据仓库约束推断");
    expect(body.parts?.[0]?.text).toContain("记录到 `.vela/plan.md` 的技术假设或 `[仓库约束]` 证据");
    expect(body.parts?.[0]?.text).toContain("把它翻译成产品问题再问");
    expect(body.parts?.[0]?.text).toContain("会改变公开契约、权限、默认值、展示或验收的假设不能作为 plan-ready");
    expect(body.parts?.[0]?.text).toContain("不要编辑产品源码、测试、依赖、package manifest、lockfile 或仓库配置");
    expect(body.parts?.[0]?.text).not.toContain("Run the Vela Pilot loop");
    expect(body.parts?.[0]?.text).not.toContain("plan, clarify, edit, test, verify");
    expect(body.parts?.[0]?.text).not.toContain("PR handoff");
    expect(body.parts?.[0]?.text).not.toContain(".vela/tasks/task-1/pr.md");
    expect(body.parts?.[0]?.text).not.toContain("/build-plan");
    expect(body.parts?.[0]?.text).not.toContain("Stay in planning mode");
    expect(JSON.parse(readFileSync(join(binding.worktree.path, ".vela/agent-mode.json"), "utf8"))).toEqual({
      agent: "vela-pilot",
      taskId: "task-1"
    });
  });

  it("passes the configured OpenCode model when creating a pending planning session", async () => {
    const requests: Array<{ url: string; method: string; body?: string; directory?: string | null }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const request = new Request(url, init);
        requests.push({
          url: request.url,
          method: request.method,
          body: typeof init?.body === "string" ? init.body : undefined,
          directory: request.headers.get("x-opencode-directory")
        });
        if (request.url.endsWith("/session") && request.method === "POST") {
          return new Response(JSON.stringify({ id: "ses_created", title: "全量审查这个作业" }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        return new Response(null, { status: 204 });
      })
    );

    const options = apiOptionsFromEnv({
      VELA_DATABASE_PATH: ":memory:",
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4097",
      VELA_OPENCODE_MODEL: "litellm-cloud/openai/deepseek-v4-flash",
      VELA_OPENCODE_PROMPT_VERIFY_TIMEOUT_MS: "0"
    });
    const binding = {
      ...runtimeBindingForControl("task-1", "http://127.0.0.1:4097"),
      runtime: {
        ...runtimeBindingForControl("task-1", "http://127.0.0.1:4097").runtime,
        primarySessionRef: { provider: "opencode" as const, rawId: "pending-task-1", serverUrl: "http://127.0.0.1:4097" }
      }
    };

    const planned = await options.runtimeAdapter?.startPlanning?.(binding, {
      task: {
        id: "task-1",
        title: "全量审查这个作业",
        stage: "planning",
        createdAt: "2026-05-24T00:00:00.000Z",
        updatedAt: "2026-05-24T00:00:00.000Z"
      },
      requirement: "全量审查这个作业"
    });

    expect(planned?.primarySessionRef?.rawId).toBe("ses_created");
    const createSession = requests.find((request) => request.url.endsWith("/session"));
    expect(createSession?.body).toBeTruthy();
    expect(JSON.parse(createSession?.body ?? "{}")).toMatchObject({
      title: "全量审查这个作业",
      agent: "vela-pilot",
      model: { providerID: "litellm-cloud", id: "openai/deepseek-v4-flash" },
      permission: expect.arrayContaining([{ permission: "question", pattern: "*", action: "allow" }])
    });
    const prompt = requests.find((request) => request.url.endsWith("/prompt_async"));
    expect(prompt?.body).toBeTruthy();
    expect(JSON.parse(prompt?.body ?? "{}")).toMatchObject({
      agent: "vela-pilot",
      model: { providerID: "litellm-cloud", modelID: "openai/deepseek-v4-flash" }
    });
  });

  it("uses the OpenCode profile model when no explicit env override is configured", async () => {
    const requests: Array<{ url: string; method: string; body?: string; directory?: string | null }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const request = new Request(url, init);
        requests.push({
          url: request.url,
          method: request.method,
          body: typeof init?.body === "string" ? init.body : undefined,
          directory: request.headers.get("x-opencode-directory")
        });
        if (request.url.endsWith("/session") && request.method === "POST") {
          return new Response(JSON.stringify({ id: "ses_created", title: "全量审查这个作业" }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        return new Response(null, { status: 204 });
      })
    );
    const profileRoot = createOpenCodeProfile({ model: "litellm-cloud/openai/deepseek-v4-flash" });

    const options = apiOptionsFromEnv({
      VELA_DATABASE_PATH: ":memory:",
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4097",
      VELA_OPENCODE_PROFILE_ROOT: profileRoot,
      VELA_OPENCODE_PROMPT_VERIFY_TIMEOUT_MS: "0"
    });
    const baseBinding = runtimeBindingForControl("task-1", "http://127.0.0.1:4097");
    const binding = {
      ...baseBinding,
      runtime: {
        ...baseBinding.runtime,
        primarySessionRef: { provider: "opencode" as const, rawId: "pending-task-1", serverUrl: "http://127.0.0.1:4097" }
      }
    };

    await options.runtimeAdapter?.startPlanning?.(binding, {
      task: {
        id: "task-1",
        title: "全量审查这个作业",
        stage: "planning",
        createdAt: "2026-05-24T00:00:00.000Z",
        updatedAt: "2026-05-24T00:00:00.000Z"
      },
      requirement: "全量审查这个作业"
    });

    const createSession = requests.find((request) => request.url.endsWith("/session"));
    expect(createSession?.body).toBeTruthy();
    expect(JSON.parse(createSession?.body ?? "{}")).toMatchObject({
      model: { providerID: "litellm-cloud", id: "openai/deepseek-v4-flash" }
    });
    const prompt = requests.find((request) => request.url.endsWith("/prompt_async"));
    expect(prompt?.body).toBeTruthy();
    expect(JSON.parse(prompt?.body ?? "{}")).toMatchObject({
      model: { providerID: "litellm-cloud", modelID: "openai/deepseek-v4-flash" }
    });
  });

  it("lets explicit VELA_OPENCODE_MODEL override the OpenCode profile model", async () => {
    const requests: Array<{ url: string; method: string; body?: string; directory?: string | null }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const request = new Request(url, init);
        requests.push({
          url: request.url,
          method: request.method,
          body: typeof init?.body === "string" ? init.body : undefined,
          directory: request.headers.get("x-opencode-directory")
        });
        if (request.url.endsWith("/session") && request.method === "POST") {
          return new Response(JSON.stringify({ id: "ses_created", title: "全量审查这个作业" }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        return new Response(null, { status: 204 });
      })
    );
    const profileRoot = createOpenCodeProfile({ model: "litellm-cloud/profile-default" });

    const options = apiOptionsFromEnv({
      VELA_DATABASE_PATH: ":memory:",
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4097",
      VELA_OPENCODE_PROFILE_ROOT: profileRoot,
      VELA_OPENCODE_MODEL: "litellm-cloud/openai/deepseek-v4-flash",
      VELA_OPENCODE_PROMPT_VERIFY_TIMEOUT_MS: "0"
    });
    const baseBinding = runtimeBindingForControl("task-1", "http://127.0.0.1:4097");
    const binding = {
      ...baseBinding,
      runtime: {
        ...baseBinding.runtime,
        primarySessionRef: { provider: "opencode" as const, rawId: "pending-task-1", serverUrl: "http://127.0.0.1:4097" }
      }
    };

    await options.runtimeAdapter?.startPlanning?.(binding, {
      task: {
        id: "task-1",
        title: "全量审查这个作业",
        stage: "planning",
        createdAt: "2026-05-24T00:00:00.000Z",
        updatedAt: "2026-05-24T00:00:00.000Z"
      },
      requirement: "全量审查这个作业"
    });

    const createSession = requests.find((request) => request.url.endsWith("/session"));
    expect(JSON.parse(createSession?.body ?? "{}")).toMatchObject({
      model: { providerID: "litellm-cloud", id: "openai/deepseek-v4-flash" }
    });
    expect(createSession?.body).not.toContain("profile-default");
  });

  it("prepares a manual OpenCode shell session without dispatching a prompt but pins the env model", async () => {
    const requests: Array<{ url: string; method: string; body?: string; directory?: string | null }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const request = new Request(url, init);
        requests.push({
          url: request.url,
          method: request.method,
          body: typeof init?.body === "string" ? init.body : undefined,
          directory: request.headers.get("x-opencode-directory")
        });
        if (request.url.endsWith("/session") && request.method === "POST") {
          return new Response(JSON.stringify({ id: "ses_manual" }), { status: 200, headers: { "content-type": "application/json" } });
        }
        return new Response(null, { status: 204 });
      })
    );

    const options = apiOptionsFromEnv({
      VELA_DATABASE_PATH: ":memory:",
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4097",
      VELA_OPENCODE_MODEL: "litellm-cloud/openai/deepseek-v4-flash",
      VELA_OPENCODE_PROMPT_VERIFY_TIMEOUT_MS: "0"
    });
    const baseBinding = runtimeBindingForControl("task-1", "http://127.0.0.1:4097");
    const binding = {
      ...baseBinding,
      runtime: {
        ...baseBinding.runtime,
        primarySessionRef: { provider: "opencode" as const, rawId: "pending-task-1", serverUrl: "http://127.0.0.1:4097" }
      }
    };

    const planned = await options.runtimeAdapter?.startPlanning?.(binding, {
      task: {
        id: "task-1",
        title: "全量审查这个作业",
        stage: "planning",
        createdAt: "2026-05-24T00:00:00.000Z",
        updatedAt: "2026-05-24T00:00:00.000Z"
      },
      requirement: "全量审查这个作业",
      autoPrompt: false
    });

    expect(planned?.primarySessionRef?.rawId).toBe("ses_manual");
    expect(requests.some((request) => request.url.includes("/prompt_async"))).toBe(false);
    const createSession = requests.find((request) => request.url.endsWith("/session"));
    expect(createSession?.body).toBeTruthy();
    expect(JSON.parse(createSession?.body ?? "{}")).toMatchObject({
      title: "全量审查这个作业",
      agent: "vela-pilot",
      model: { providerID: "litellm-cloud", id: "openai/deepseek-v4-flash" },
      permission: expect.arrayContaining([{ permission: "question", pattern: "*", action: "allow" }])
    });
  });

  it("ignores the deprecated fallback model env when no explicit OpenCode model override is configured", async () => {
    const requests: Array<{ url: string; method: string; body?: string; directory?: string | null }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const request = new Request(url, init);
        requests.push({
          url: request.url,
          method: request.method,
          body: typeof init?.body === "string" ? init.body : undefined,
          directory: request.headers.get("x-opencode-directory")
        });
        if (request.url.endsWith("/session") && request.method === "POST") {
          return new Response(JSON.stringify({ id: "ses_created", title: "全量审查这个作业" }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        return new Response(null, { status: 204 });
      })
    );

    const options = apiOptionsFromEnv({
      VELA_DATABASE_PATH: ":memory:",
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4097",
      VELA_OPENCODE_FALLBACK_MODEL: "volcano/legacy-fallback-model",
      VELA_OPENCODE_PROMPT_VERIFY_TIMEOUT_MS: "0"
    });
    const binding = runtimeBindingForControl("task-1", "http://127.0.0.1:4097");

    await options.runtimeAdapter?.startPlanning?.(binding, {
      task: {
        id: "task-1",
        title: "全量审查这个作业",
        stage: "planning",
        createdAt: "2026-05-24T00:00:00.000Z",
        updatedAt: "2026-05-24T00:00:00.000Z"
      },
      requirement: "全量审查这个作业"
    });

    const createSession = requests.find((request) => request.url.endsWith("/session"));
    expect(JSON.parse(createSession?.body ?? "{}")).not.toHaveProperty("model");
    const promptRequests = requests.filter((request) => request.url.includes("/prompt_async"));
    expect(promptRequests).toHaveLength(1);
    expect(JSON.parse(promptRequests[0]?.body ?? "{}")).not.toHaveProperty("model");
  });

  it("does not retry with a Vela fallback model when the planning prompt dispatch fails", async () => {
    const requests: Array<{ url: string; method: string; body?: string; directory?: string | null }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const request = new Request(url, init);
        const body = typeof init?.body === "string" ? init.body : undefined;
        requests.push({
          url: request.url,
          method: request.method,
          body,
          directory: request.headers.get("x-opencode-directory")
        });

        if (request.url.includes("/session/ses_primary/prompt_async")) {
          return new Response("primary model unavailable", { status: 502 });
        }
        throw new Error(`unexpected request ${request.method} ${request.url}`);
      })
    );

    const options = apiOptionsFromEnv({
      VELA_DATABASE_PATH: ":memory:",
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4097",
      VELA_OPENCODE_MODEL: "litellm-cloud/openai/deepseek-v4-flash",
      VELA_OPENCODE_FALLBACK_MODEL: "volcano/legacy-fallback-model"
    });
    const binding = runtimeBindingForControl("task-1", "http://127.0.0.1:4097");

    await expect(
      options.runtimeAdapter?.startPlanning?.(binding, {
        task: {
          id: "task-1",
          title: "全量审查这个作业",
          stage: "planning",
          createdAt: "2026-05-24T00:00:00.000Z",
          updatedAt: "2026-05-24T00:00:00.000Z"
        },
        requirement: "全量审查这个作业"
      })
    ).rejects.toThrow();

    const promptRequests = requests.filter((request) => request.url.includes("/prompt_async"));
    expect(promptRequests).toHaveLength(1);
    expect(JSON.parse(promptRequests[0]?.body ?? "{}").model).toEqual({ providerID: "litellm-cloud", modelID: "openai/deepseek-v4-flash" });
    expect(promptRequests.some((request) => request.body?.includes("volcano"))).toBe(false);
  });

  it("starts a real HTTP server for browser clients", async () => {
    const { app } = await startApiServer({
      env: {
        VELA_DATABASE_PATH: ":memory:",
        VELA_API_HOST: "127.0.0.1",
        VELA_API_PORT: "0",
        VELA_CLARIFICATION_GATE: "0"
      }
    });

    try {
      const address = app.server.address();
      if (!address || typeof address === "string") {
        throw new Error("Fastify did not expose a TCP address");
      }

      const response = await fetch(`http://127.0.0.1:${address.port}/api/tasks`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ requirement: "文章详情页新增字数统计" })
      });

      expect(response.status).toBe(202);
      expect((await response.json()).task.stage).toBe("created");
    } finally {
      await app.close();
    }
  });
});

function runtimeBindingForControl(taskId: string, serverUrl: string) {
  return {
    schemaVersion: "vela.runtime_binding.v1" as const,
    id: `runtime-${taskId}`,
    taskId,
    worktree: {
      id: `worktree-${taskId}`,
      path: `/tmp/vela/${taskId}`,
      branch: `vela/${taskId}`,
      baseSha: "base"
    },
    runtime: {
      kind: "opencode" as const,
      status: "executing" as const,
      ownership: "attached" as const,
      serverProcessRef: {
        provider: "opencode-server",
        rawId: "configured-server",
        serverUrl
      },
      primarySessionRef: {
        provider: "opencode" as const,
        rawId: "ses_primary",
        serverUrl
      }
    },
    createdAt: "2026-05-24T00:00:00.000Z",
    updatedAt: "2026-05-24T00:00:00.000Z"
  };
}

function createGitFixture() {
  const root = mkdtempSync(join(tmpdir(), "vela-api-server-"));
  const repo = join(root, "repo");
  mkdirSync(repo);
  git(repo, "init");
  git(repo, "config", "user.email", "vela@example.test");
  git(repo, "config", "user.name", "Vela Test");
  writeFileSync(join(repo, "README.md"), "# fixture\n");
  git(repo, "add", "README.md");
  git(repo, "commit", "-m", "fixture");
  return { root, repo };
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function createOpenCodeProfile(input: { model: string }) {
  const root = mkdtempSync(join(tmpdir(), "vela-api-opencode-profile-"));
  const configDir = join(root, "xdg/config/opencode");
  mkdirSync(configDir, { recursive: true });
  writeFileSync(
    join(configDir, "opencode.json"),
    JSON.stringify({
      $schema: "https://opencode.ai/config.json",
      model: input.model,
      provider: {
        "litellm-cloud": {
          models: {
            "openai/deepseek-v4-flash": { name: "openai/deepseek-v4-flash" },
            "profile-default": { name: "profile-default" }
          }
        }
      }
    })
  );
  return root;
}
