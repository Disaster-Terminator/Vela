import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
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
      VELA_WORKTREE_ROOT: ".vela/worktrees",
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4096"
    });

    expect(ready).toMatchObject({
      mode: "full_runtime",
      requireRuntime: true,
      sandboxRepoConfigured: true,
      opencodeServerConfigured: true,
      runtimeAdapterConfigured: true,
      sandboxRepoPath: "/repo/conduit",
      opencodeServerUrl: "http://127.0.0.1:4096",
      missing: []
    });
    expect(renderRuntimeStatusReport(ready)).toContain("Runtime mode: FULL END-TO-END");
    expect(renderRuntimeStatusReport(ready)).toContain("Sandbox repo: /repo/conduit");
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
      runtimeAdapterConfigured: true
    });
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
    expect(binding?.worktree.path).toContain(`.vela/tasks/${taskId}/worktree`);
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
      VELA_OPENCODE_MODEL: "litellm-cloud/doubao-seed-2.0-lite",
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
      VELA_OPENCODE_MODEL: "litellm-cloud/doubao-seed-2.0-lite",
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
    expect(body.model).toEqual({ providerID: "litellm-cloud", modelID: "doubao-seed-2.0-lite" });
    expect(body.system).toBeUndefined();
    expect(body.agent).toBe("vela-pilot");
    expect(body.parts?.[0]?.text).toContain("全量审查这个作业");
    expect(body.parts?.[0]?.text).toContain("Vela task id: task-1");
    expect(body.parts?.[0]?.text).toContain("Current OpenCode cwd is the task repo worktree");
    expect(body.parts?.[0]?.text).toContain("Required plan file, relative to cwd: .vela/plan.md");
    expect(body.parts?.[0]?.text).toContain("Write the plan only with the relative path .vela/plan.md");
    expect(body.parts?.[0]?.text).toContain("Do not use an absolute path");
    expect(body.parts?.[0]?.text).toContain("Do not create nested `.vela/tasks/<taskId>` artifact directories");
    expect(body.parts?.[0]?.text).not.toContain(binding.worktree.path);
    expect(body.parts?.[0]?.text).toContain("Communicate with the user in Chinese");
    expect(body.parts?.[0]?.text).toContain("Write the Vela plan in Chinese");
    expect(body.parts?.[0]?.text).toContain("Run the Vela Pilot loop");
    expect(body.parts?.[0]?.text).toContain("For complex or high-ambiguity tasks, call the OpenCode Question tool");
    expect(body.parts?.[0]?.text).toContain("Ask a short batch of focused questions");
    expect(body.parts?.[0]?.text).toContain("Do not ask whether you should write the plan");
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
      VELA_OPENCODE_MODEL: "litellm-cloud/doubao-seed-2.0-lite",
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
      model: { providerID: "litellm-cloud", id: "doubao-seed-2.0-lite" },
      permission: expect.arrayContaining([{ permission: "question", pattern: "*", action: "allow" }])
    });
    const prompt = requests.find((request) => request.url.endsWith("/prompt_async"));
    expect(prompt?.body).toBeTruthy();
    expect(JSON.parse(prompt?.body ?? "{}")).toMatchObject({
      agent: "vela-pilot",
      model: { providerID: "litellm-cloud", modelID: "doubao-seed-2.0-lite" }
    });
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
      VELA_OPENCODE_MODEL: "litellm-cloud/doubao-seed-2.0-lite",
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
      model: { providerID: "litellm-cloud", id: "doubao-seed-2.0-lite" },
      permission: expect.arrayContaining([{ permission: "question", pattern: "*", action: "allow" }])
    });
  });

  it("falls back to the configured secondary OpenCode model when planning prompt dispatch fails", async () => {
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
        const parsed = body ? JSON.parse(body) : {};
        if (parsed.model?.providerID === "litellm-cloud") {
          return new Response("primary model unavailable", { status: 502 });
        }
        return new Response(null, { status: 204 });
      })
    );

    const options = apiOptionsFromEnv({
      VELA_DATABASE_PATH: ":memory:",
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4097",
      VELA_OPENCODE_MODEL: "litellm-cloud/doubao-seed-2.0-lite",
      VELA_OPENCODE_FALLBACK_MODEL: "volcano/doubao-seed-2.0-lite",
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

    const promptRequests = requests.filter((request) => request.url.includes("/prompt_async"));
    expect(promptRequests).toHaveLength(2);
    expect(JSON.parse(promptRequests[0]?.body ?? "{}").model).toEqual({ providerID: "litellm-cloud", modelID: "doubao-seed-2.0-lite" });
    expect(JSON.parse(promptRequests[1]?.body ?? "{}").model).toEqual({ providerID: "volcano", modelID: "doubao-seed-2.0-lite" });
  });

  it("falls back when OpenCode accepts a planning prompt but records an empty assistant response", async () => {
    const requests: Array<{ url: string; method: string; body?: string; directory?: string | null }> = [];
    let promptCount = 0;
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
          promptCount += 1;
          return new Response(null, { status: 204 });
        }
        if (request.url.includes("/session/status")) {
          return new Response(JSON.stringify({ ses_primary: { type: "idle" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        if (request.url.includes("/session/ses_primary/message")) {
          return new Response(
            JSON.stringify(
              promptCount === 1
                ? [
                    { info: { role: "user" }, parts: [{ type: "text", text: "全量审查这个作业" }] },
                    { info: { role: "assistant" }, parts: [] }
                  ]
                : [
                    { info: { role: "user" }, parts: [{ type: "text", text: "全量审查这个作业" }] },
                    { info: { role: "assistant" }, parts: [{ type: "text", text: "计划：先读上下文，再写测试。" }] }
                  ]
            ),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        throw new Error(`unexpected request ${request.method} ${request.url}`);
      })
    );

    const options = apiOptionsFromEnv({
      VELA_DATABASE_PATH: ":memory:",
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4097",
      VELA_OPENCODE_MODEL: "litellm-cloud/doubao-seed-2.0-lite",
      VELA_OPENCODE_FALLBACK_MODEL: "volcano/doubao-seed-2.0-lite"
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

    const promptRequests = requests.filter((request) => request.url.includes("/prompt_async"));
    expect(promptRequests).toHaveLength(2);
    expect(JSON.parse(promptRequests[0]?.body ?? "{}").model).toEqual({ providerID: "litellm-cloud", modelID: "doubao-seed-2.0-lite" });
    expect(JSON.parse(promptRequests[1]?.body ?? "{}").model).toEqual({ providerID: "volcano", modelID: "doubao-seed-2.0-lite" });
    expect(requests.some((request) => request.url.includes("/session/ses_primary/message"))).toBe(true);
  });

  it("falls back when OpenCode accepts a planning prompt but session messages are unavailable after completion", async () => {
    const requests: Array<{ url: string; method: string; body?: string; directory?: string | null }> = [];
    let promptCount = 0;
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
          promptCount += 1;
          return new Response(null, { status: 204 });
        }
        if (request.url.includes("/session/ses_primary/abort")) {
          return new Response(JSON.stringify(true), { status: 200, headers: { "content-type": "application/json" } });
        }
        if (request.url.includes("/session/status")) {
          return new Response(JSON.stringify({ ses_primary: { type: "idle" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        if (request.url.includes("/session/ses_primary/message")) {
          if (promptCount === 1) {
            return new Response("message read failed", { status: 502 });
          }
          return new Response(JSON.stringify([{ info: { role: "assistant" }, parts: [{ type: "text", text: "计划：先读上下文，再写测试。" }] }]), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        throw new Error(`unexpected request ${request.method} ${request.url}`);
      })
    );

    const options = apiOptionsFromEnv({
      VELA_DATABASE_PATH: ":memory:",
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4097",
      VELA_OPENCODE_MODEL: "litellm-cloud/doubao-seed-2.0-lite",
      VELA_OPENCODE_FALLBACK_MODEL: "volcano/doubao-seed-2.0-lite"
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

    const promptRequests = requests.filter((request) => request.url.includes("/prompt_async"));
    expect(promptRequests).toHaveLength(2);
    expect(requests.some((request) => request.url.includes("/session/ses_primary/abort"))).toBe(true);
    expect(JSON.parse(promptRequests[1]?.body ?? "{}").model).toEqual({ providerID: "volcano", modelID: "doubao-seed-2.0-lite" });
  });

  it("aborts a stuck primary planning turn before sending the fallback prompt", async () => {
    const requests: Array<{ url: string; method: string; body?: string; directory?: string | null }> = [];
    let promptCount = 0;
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
          promptCount += 1;
          return new Response(null, { status: 204 });
        }
        if (request.url.includes("/session/ses_primary/abort")) {
          return new Response(JSON.stringify(true), { status: 200, headers: { "content-type": "application/json" } });
        }
        if (request.url.includes("/session/status")) {
          return new Response(JSON.stringify({ ses_primary: promptCount === 1 ? { type: "busy" } : { type: "idle" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        if (request.url.includes("/session/ses_primary/message")) {
          return new Response(
            JSON.stringify(
              promptCount === 1
                ? [{ info: { role: "user" }, parts: [{ type: "text", text: "全量审查这个作业" }] }]
                : [{ info: { role: "assistant" }, parts: [{ type: "text", text: "计划：先读上下文，再写测试。" }] }]
            ),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        throw new Error(`unexpected request ${request.method} ${request.url}`);
      })
    );

    const options = apiOptionsFromEnv({
      VELA_DATABASE_PATH: ":memory:",
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4097",
      VELA_OPENCODE_MODEL: "litellm-cloud/doubao-seed-2.0-lite",
      VELA_OPENCODE_FALLBACK_MODEL: "volcano/doubao-seed-2.0-lite",
      VELA_OPENCODE_PROMPT_VERIFY_TIMEOUT_MS: "1",
      VELA_OPENCODE_PROMPT_VERIFY_INTERVAL_MS: "0"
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

    const promptRequests = requests.filter((request) => request.url.includes("/prompt_async"));
    expect(promptRequests).toHaveLength(2);
    const abortIndex = requests.findIndex((request) => request.url.includes("/session/ses_primary/abort"));
    expect(abortIndex).toBeGreaterThanOrEqual(0);
    expect(abortIndex).toBeLessThan(requests.findLastIndex((request) => request.url.includes("/prompt_async")));
    expect(JSON.parse(promptRequests[1]?.body ?? "{}").model).toEqual({ providerID: "volcano", modelID: "doubao-seed-2.0-lite" });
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
