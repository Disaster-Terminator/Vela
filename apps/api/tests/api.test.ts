import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApiApp } from "../src/index.js";
import { createSqliteStorage } from "@vela/storage";

describe("Vela API", () => {
  it("allows the local OpenCode shell to call task APIs from its own dev origin", async () => {
    const app = buildApiApp({
      databasePath: ":memory:"
    });

    const response = await app.inject({
      method: "OPTIONS",
      url: "/api/tasks/task-1/snapshot",
      headers: {
        origin: "http://127.0.0.1:5174",
        "access-control-request-method": "GET"
      }
    });

    expect(response.statusCode).toBe(204);
    expect(response.headers["access-control-allow-origin"]).toBe("http://127.0.0.1:5174");
    expect(response.headers["access-control-allow-methods"]).toContain("GET");

    const actualResponse = await app.inject({
      method: "GET",
      url: "/api/runtime/status",
      headers: {
        origin: "http://127.0.0.1:5174"
      }
    });

    expect(actualResponse.statusCode).toBe(200);
    expect(actualResponse.headers["access-control-allow-origin"]).toBe("http://127.0.0.1:5174");
    await app.close();
  });

  it("reports whether the current API can create runtime-backed tasks", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      runtimeStatus: {
        mode: "chat_only",
        requireRuntime: false,
        sandboxRepoConfigured: false,
        opencodeServerConfigured: false,
        runtimeAdapterConfigured: false,
        missing: []
      }
    });

    const response = await app.inject({ method: "GET", url: "/api/runtime/status" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      mode: "chat_only",
      missing: []
    });
    await app.close();
  });

  it("reports unreachable when the configured OpenCode server cannot be reached", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      runtimeStatus: {
        mode: "full_runtime",
        requireRuntime: true,
        sandboxRepoConfigured: true,
        opencodeServerConfigured: true,
        runtimeAdapterConfigured: true,
        opencodeServerUrl: "http://opencode.test",
        missing: []
      },
      fetch: async () => {
        throw new TypeError("fetch failed");
      }
    });

    const response = await app.inject({ method: "GET", url: "/api/runtime/status" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      mode: "unreachable",
      opencodeServerConfigured: true,
      opencodeServerReachable: false,
      runtimeAdapterConfigured: true,
      runtimeUnavailableReason: expect.stringContaining("fetch failed")
    });
    await app.close();
  });

  it("uses the model adapter as the primary DSL draft source when it returns valid JSON", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-api-model-call-"));
    const databasePath = join(root, "vela.db");
    const app = buildApiApp({
      databasePath,
      dslModel: {
        metadata: () => ({ provider: "volcengine-ark", model: "doubao-seed-2.0-lite", baseUrl: "http://model.test/v1" }),
        complete: async () => ({
          model: "doubao-seed-2.0-lite",
          content: JSON.stringify({
            schemaVersion: "vela.dsl.v1",
            intent: "frontend.add_tab",
            entity: "User",
            layers: ["frontend"],
            surfaces: [{ kind: "profile_page", route: "/profile/:username", componentHint: "Profile" }],
            fields: [{ name: "aboutMe", source: "User.bio" }],
            constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
            acceptanceCriteria: ["Profile 页面出现 About Me Tab"],
            verify: { commands: [{ command: "npm run build -w frontend", required: true }] }
          }),
          finishReason: "stop",
          usage: { promptTokens: 13, completionTokens: 17, totalTokens: 30 }
        })
      }
    });

    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    await waitForTaskStage(app, created.json().task.id, "skill_matched");
    const artifacts = await app.inject({ method: "GET", url: `/api/tasks/${created.json().task.id}/artifacts` });

    expect(artifacts.json().artifacts.find((artifact: { kind: string }) => artifact.kind === "dsl").payload.intent).toBe("frontend.add_tab");
    await app.close();

    const store = createSqliteStorage({ databasePath });
    store.migrate();
    expect(store.listModelCalls(created.json().task.id)).toEqual([
      expect.objectContaining({
        taskId: created.json().task.id,
        provider: "volcengine-ark",
        model: "doubao-seed-2.0-lite",
        purpose: "dsl_resolution",
        status: "succeeded",
        promptTokens: 13,
        completionTokens: 17,
        totalTokens: 30,
        error: null
      })
    ]);
    store.close();
  });

  it("returns a task immediately while requirement analysis continues in the task view", async () => {
    let resolveDsl!: (value: string) => void;
    const dslReady = new Promise<string>((resolve) => {
      resolveDsl = resolve;
    });
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      dslModel: {
        metadata: () => ({ provider: "slow-model", model: "dsl", baseUrl: "http://model.test/v1" }),
        complete: async () => ({
          model: "dsl",
          content: await dslReady,
          finishReason: "stop",
          usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }
        })
      }
    });

    const createdPromise = app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const firstResult = await Promise.race([
      createdPromise,
      new Promise<"still_waiting">((resolve) => setTimeout(() => resolve("still_waiting"), 25))
    ]);

    expect(firstResult).not.toBe("still_waiting");
    const created = firstResult === "still_waiting" ? undefined : firstResult;
    if (!created) {
      throw new Error("task creation did not return before DSL resolution");
    }
    const taskId = created.json().task.id;
    expect(created.statusCode).toBe(201);
    expect(created.json().task.stage).toBe("created");
    expect(created.json().artifacts).toEqual([]);
    const initialSnapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    expect(initialSnapshot.json().transcript).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: "assistant",
          text: expect.stringContaining("正在理解需求")
        })
      ])
    );

    resolveDsl(
      JSON.stringify({
        schemaVersion: "vela.dsl.v1",
        intent: "frontend.add_field",
        entity: "Article",
        layers: ["frontend"],
        surfaces: [{ kind: "article_page", route: "/article/:slug", componentHint: "Article" }],
        fields: [{ name: "wordCount", source: "Article.body" }],
        constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
        acceptanceCriteria: ["Article 页面出现字数统计"],
        verify: { commands: [{ command: "npm run build -w frontend", required: true }] }
      })
    );
    await waitForTaskStage(app, taskId, "clarifying");

    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    expect(snapshot.json().blockingInteraction).toMatchObject({ kind: "question" });
    expect(snapshot.json().task.stage).toBe("clarifying");
    await app.close();
  });

  it("accepts clarification answers immediately while plan generation continues in the task view", async () => {
    let resolveFinalDsl!: (value: string) => void;
    const finalDslReady = new Promise<string>((resolve) => {
      resolveFinalDsl = resolve;
    });
    let modelCalls = 0;
    const articleDsl = JSON.stringify({
      schemaVersion: "vela.dsl.v1",
      intent: "frontend.add_field",
      entity: "Article",
      layers: ["frontend"],
      surfaces: [{ kind: "article_page", route: "/article/:slug", componentHint: "Article" }],
      fields: [{ name: "wordCount", source: "Article.body" }],
      constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
      acceptanceCriteria: ["Article 页面出现字数统计"],
      verify: { commands: [{ command: "npm run build -w frontend", required: true }] }
    });
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now),
      dslModel: {
        metadata: () => ({ provider: "slow-model", model: "dsl", baseUrl: "http://model.test/v1" }),
        complete: async () => {
          modelCalls += 1;
          return {
            model: "dsl",
            content: modelCalls === 1 ? articleDsl : await finalDslReady,
            finishReason: "stop",
            usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }
          };
        }
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "clarifying");

    const clarifiedPromise = app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/clarifications`,
      payload: {
        answers: [
          { slot: "placement", value: "正文下方" },
          { slot: "emptyBodyBehavior", value: "正文为空时显示 0 字" }
        ]
      }
    });
    const firstResult = await Promise.race([
      clarifiedPromise,
      new Promise<"still_waiting">((resolve) => setTimeout(() => resolve("still_waiting"), 25))
    ]);

    expect(firstResult).not.toBe("still_waiting");
    if (firstResult === "still_waiting") {
      throw new Error("clarification submission did not return before final DSL resolution");
    }
    expect(firstResult.statusCode).toBe(202);
    expect(firstResult.json().task.stage).toBe("requirement_ready");
    const acceptedSnapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    expect(acceptedSnapshot.json().blockingInteraction).toBeUndefined();

    resolveFinalDsl(articleDsl);
    await waitForTaskStage(app, taskId, "waiting_user");
    const plannedSnapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    expect(plannedSnapshot.json().plan).toMatchObject({ goal: expect.stringContaining("文章详情页新增字数统计") });
    await app.close();
  });

  it("drafts a plan directly when the requirement already answers required clarification slots", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now)
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计，放在正文下方；正文为空时显示 0 字，预计 0 分钟。" }
    });
    const taskId = created.json().task.id;

    await waitForTaskStage(app, taskId, "waiting_user");
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(snapshot.json().blockingInteraction).toBeUndefined();
    expect(snapshot.json().plan).toMatchObject({
      goal: expect.stringContaining("文章详情页新增字数统计"),
      files: expect.arrayContaining(["frontend/src/routes/Article/Article.jsx"])
    });
    expect(snapshot.json().evidence).toMatchObject({
      contextFiles: expect.arrayContaining([expect.objectContaining({ path: "frontend/src/routes/Article/Article.jsx" })]),
      plannedFiles: expect.arrayContaining(["frontend/src/routes/Article/Article.jsx"]),
      changedFiles: []
    });
    expect(JSON.stringify(snapshot.json().transcript)).toContain("Context evidence: frontend/src/routes/Article/Article.jsx");
    await app.close();
  });

  it("returns readable artifact gates for the bound task session", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now)
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计，放在正文下方；正文为空时显示 0 字，预计 0 分钟。" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "waiting_user");

    const response = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/artifact-gates` });

    expect(response.statusCode).toBe(200);
    expect(response.headers["access-control-allow-origin"]).toBe("*");
    expect(response.json()).toMatchObject({
      schemaVersion: "vela.artifact_gates.v1",
      taskId,
      sessionContinuity: "same_primary_session",
      artifactWorkspace: {
        root: `.vela/tasks/${taskId}`,
        files: {
          plan: `.vela/tasks/${taskId}/plan.md`
        }
      },
      gates: expect.arrayContaining([
        expect.objectContaining({ kind: "requirement", status: "ready", ready: true, required: true }),
        expect.objectContaining({ kind: "context_manifest", status: "ready", ready: true, required: true }),
        expect.objectContaining({ kind: "delivery_plan", status: "ready", ready: true, required: true }),
        expect.objectContaining({ kind: "change_artifact", status: "pending", ready: false, required: true }),
        expect.objectContaining({ kind: "verify_report", status: "pending", ready: false, required: true })
      ])
    });
    await app.close();
  });

  it("falls back explicitly when the model adapter DSL draft is invalid", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      dslModel: {
        complete: async () => ({ content: "not json" })
      }
    });

    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "Popular Tags 侧边栏前 5 个打标高亮" }
    });
    const taskId = created.json().task.id;
    const artifacts = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/artifacts` });
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });

    expect(artifacts.json().artifacts.find((artifact: { kind: string }) => artifact.kind === "dsl").payload.intent).toBe(
      "frontend.highlight_list_items"
    );
    expect(JSON.stringify(events.json())).toContain("DSL fallback: model DSL failed");
    await app.close();
  });

  it("routes comment likes to the backend comment reactions DSL fallback", async () => {
    const app = buildApiApp({ databasePath: ":memory:" });

    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "给文章评论增加点赞功能，评论列表展示点赞状态和点赞数量" }
    });
    const taskId = created.json().task.id;
    const artifacts = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/artifacts` });

    expect(artifacts.json().artifacts.find((artifact: { kind: string }) => artifact.kind === "dsl").payload).toMatchObject({
      intent: "backend.add_comment_reaction",
      entity: "Comment",
      layers: ["backend", "db", "frontend"],
      constraints: { backendChange: true, persistence: true, fakeDataAllowed: false }
    });
    expect(artifacts.json().artifacts.find((artifact: { kind: string }) => artifact.kind === "skill_match").payload.skillId).toBe(
      "backend-comment-reactions"
    );
    await app.close();
  });

  it("routes Article cover image persistence to a full-stack persisted-field skill", async () => {
    const app = buildApiApp({ databasePath: ":memory:" });

    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "Article 模型加 coverImage 字段，新建/编辑文章表单支持输入 URL，列表卡片和详情页展示封面图" }
    });
    const taskId = created.json().task.id;
    const artifacts = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/artifacts` });
    const dsl = artifacts.json().artifacts.find((artifact: { kind: string }) => artifact.kind === "dsl").payload;

    expect(dsl).toMatchObject({
      intent: "article.add_persisted_field",
      entity: "Article",
      layers: ["backend", "db", "frontend"],
      fields: [{ name: "coverImage", source: "persisted:Article.coverImage" }],
      constraints: { backendChange: true, persistence: true, fakeDataAllowed: false }
    });
    expect(artifacts.json().artifacts.find((artifact: { kind: string }) => artifact.kind === "skill_match").payload.skillId).toBe(
      "article-persisted-field"
    );
    await app.close();
  });

  it("routes Article last-edited display to an existing API field skill instead of the word-count fallback", async () => {
    const app = buildApiApp({ databasePath: ":memory:" });

    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页展示最后编辑于 X 小时前，使用 updatedAt 字段" }
    });
    const taskId = created.json().task.id;
    const artifacts = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/artifacts` });
    const payloads = artifacts.json().artifacts;
    const dsl = payloads.find((artifact: { kind: string }) => artifact.kind === "dsl").payload;
    const skill = payloads.find((artifact: { kind: string }) => artifact.kind === "skill_match").payload;

    expect(dsl).toMatchObject({
      entity: "Article",
      fields: [{ name: "updatedAt", source: expect.stringContaining("updatedAt") }]
    });
    expect(dsl.constraints.backendChange).toBe(false);
    expect(JSON.stringify(artifacts.json())).not.toContain("\"backend/**\"");
    expect(JSON.stringify(dsl)).not.toContain("wordCount");
    expect(skill.skillId).toBe("frontend-display-existing-api-field");
    await app.close();
  });

  it("does not turn an updatedAt backend guarantee into a frontend-only execution policy", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now)
    });

    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: {
        requirement: "利用 updatedAt 在文章详情页展示最后编辑于 X 小时前，同时后端保证 update 会刷新该字段，并补充测试。"
      }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "waiting_user");
    const artifacts = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/artifacts` });
    const skillMatch = artifacts.json().artifacts.find((artifact: { kind: string }) => artifact.kind === "skill_match")?.payload;
    const accepted = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/plan/accept` });
    const execution = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/artifacts` });
    const executionContract = execution
      .json()
      .artifacts.find((artifact: { kind: string }) => artifact.kind === "opencode_execution")?.payload;

    expect(accepted.statusCode).toBe(409);
    expect(skillMatch?.skillId).toBe("frontend-display-existing-api-field");
    expect(accepted.json().issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "missing_requirement_boundary_evidence" })])
    );
    expect(JSON.stringify(executionContract ?? {})).not.toContain("\"backend/**\"");
    expect(JSON.stringify(executionContract ?? {})).not.toContain("\"frontend/src/**\"");
    await app.close();
  });

  it("keeps explicit word-count fallback ahead of ambiguous comment-like text", async () => {
    const app = buildApiApp({ databasePath: ":memory:" });

    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "把文章评论的点赞数量提示放到字数统计旁边" }
    });
    const taskId = created.json().task.id;
    const artifacts = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/artifacts` });

    expect(artifacts.json().artifacts.find((artifact: { kind: string }) => artifact.kind === "dsl").payload).toMatchObject({
      intent: "frontend.display_derived_field",
      entity: "Article",
      constraints: { backendChange: false, persistence: false, fakeDataAllowed: false }
    });
    await app.close();
  });

  it("keeps DSL fallback diagnostics out of the user transcript while showing clarification questions", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      dslModel: {
        complete: async () => ({ content: JSON.stringify({ schemaVersion: "vela.dsl.v1" }) })
      }
    });

    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const transcriptText = JSON.stringify(snapshot.json().transcript);
    const logsText = JSON.stringify(snapshot.json().logs);

    expect(snapshot.json().task.stage).toBe("clarifying");
    expect(transcriptText).toContain("文章详情页新增字数统计");
    expect(transcriptText).toContain("请确认");
    expect(transcriptText).toContain("页面的哪个位置");
    expect(snapshot.json().transcript).toContainEqual(
      expect.objectContaining({
        role: "system",
        question: expect.objectContaining({
          answerMode: "clarification",
          questions: expect.arrayContaining([
            expect.objectContaining({
              slot: expect.any(String),
              question: expect.any(String),
              options: expect.any(Array),
              custom: true
            })
          ])
        })
      })
    );
    expect(snapshot.json().blockingInteraction).toMatchObject({
      kind: "question",
      source: "vela_clarification",
      question: {
        answerMode: "clarification",
        questions: expect.arrayContaining([
          expect.objectContaining({
            slot: expect.any(String),
            question: expect.any(String)
          })
        ])
      }
    });
    expect(transcriptText).not.toContain("DSL fallback");
    expect(logsText).toContain("DSL fallback");
    await app.close();
  });

  it("rejects task creation in runtime-required mode when execution runtime is not configured", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      requireRuntime: true,
      clarificationGate: true
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      code: "RUNTIME_NOT_CONFIGURED",
      error: expect.stringContaining("VELA_SANDBOX_REPO_PATH")
    });
    await app.close();
  });

  it("rejects frontend runtime task creation on a chat-only API before creating a dead task", async () => {
    const app = buildApiApp({ databasePath: ":memory:" });

    const response = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计", requireRuntime: true }
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ code: "RUNTIME_NOT_CONFIGURED" });

    const tasks = await app.inject({ method: "GET", url: "/api/tasks" });
    expect(tasks.json().total).toBe(0);
    await app.close();
  });

  it("rejects runtime task creation before creating a dead task when OpenCode is unreachable", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      requireRuntime: true,
      clarificationGate: true,
      runtimeStatus: {
        mode: "full_runtime",
        requireRuntime: true,
        sandboxRepoConfigured: true,
        opencodeServerConfigured: true,
        runtimeAdapterConfigured: true,
        opencodeServerUrl: "http://opencode.test",
        missing: []
      },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now),
      runtimeAdapter: {
        steer: async () => {},
        abort: async () => {},
        kill: async () => {},
        listPermissions: async () => [],
        listQuestions: async () => [],
        replyPermission: async () => {},
        replyQuestion: async () => {}
      },
      runTask: async () => {
        throw new Error("runTask must not start when OpenCode is unreachable");
      },
      fetch: async () => {
        throw new TypeError("fetch failed");
      }
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计", requireRuntime: true }
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      code: "RUNTIME_UNAVAILABLE",
      error: expect.stringContaining("OpenCode")
    });

    const tasks = await app.inject({ method: "GET", url: "/api/tasks" });
    expect(tasks.json().total).toBe(0);
    await app.close();
  });

  it("does not call a DSL model unless key, model, and base URL are all explicitly configured", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: {
        VELA_DSL_MODEL_API_KEY: "local-key"
      },
      fetch: async () => {
        throw new Error("provider should not be called without explicit model and base URL");
      }
    });

    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const events = await app.inject({ method: "GET", url: `/api/tasks/${created.json().task.id}/events` });

    expect(created.statusCode).toBe(201);
    expect(JSON.stringify(events.json())).toContain("DSL fallback: model adapter is not configured");
    expect(JSON.stringify(events.json())).not.toContain("Invalid model name");
    await app.close();
  });

  it("uses the explicitly configured DSL model endpoint and model name", async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: {
        VELA_DSL_MODEL_API_KEY: "local-key",
        VELA_DSL_MODEL: "configured-model",
        VELA_DSL_MODEL_BASE_URL: "http://model-gateway.test/v1"
      },
      fetch: async (url, init) => {
        requests.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    schemaVersion: "vela.dsl.v1",
                    intent: "frontend.display_derived_field",
                    entity: "Article",
                    layers: ["frontend"],
                    surfaces: [{ kind: "article_page", route: "/article/:slug", componentHint: "Article" }],
                    fields: [{ name: "wordCount", source: "Article.body" }],
                    constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
                    acceptanceCriteria: ["文章详情页展示字数统计"],
                    verify: { commands: [{ command: "npm run test", required: true }] }
                  })
                },
                finish_reason: "stop"
              }
            ]
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
    });

    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    await waitForTaskStage(app, created.json().task.id, "skill_matched");
    const artifacts = await app.inject({ method: "GET", url: `/api/tasks/${created.json().task.id}/artifacts` });
    const events = await app.inject({ method: "GET", url: `/api/tasks/${created.json().task.id}/events` });

    expect(requests[0]).toMatchObject({
      url: "http://model-gateway.test/v1/chat/completions",
      body: { model: "configured-model" }
    });
    expect(artifacts.json().artifacts.find((artifact: { kind: string }) => artifact.kind === "dsl").payload.intent).toBe(
      "frontend.display_derived_field"
    );
    expect(JSON.stringify(events.json())).not.toContain("DSL fallback");
    await app.close();
  });

  it("falls back to an explicitly configured secondary DSL endpoint when the primary provider fails", async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      githubEnv: {
        VELA_DSL_MODEL_API_KEY: "primary-key",
        VELA_DSL_MODEL: "primary-model",
        VELA_DSL_MODEL_BASE_URL: "http://primary-model.test/v1",
        VELA_DSL_MODEL_FALLBACK_API_KEY: "fallback-key",
        VELA_DSL_MODEL_FALLBACK: "fallback-model",
        VELA_DSL_MODEL_FALLBACK_BASE_URL: "http://fallback-model.test/v1"
      },
      fetch: async (url, init) => {
        requests.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
        if (String(url).startsWith("http://primary-model.test")) {
          return new Response(JSON.stringify({ error: { message: "primary rejected model" } }), {
            status: 400,
            headers: { "content-type": "application/json" }
          });
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    schemaVersion: "vela.dsl.v1",
                    intent: "frontend.display_derived_field",
                    entity: "Article",
                    layers: ["frontend"],
                    surfaces: [{ kind: "article_page", route: "/article/:slug", componentHint: "Article" }],
                    fields: [{ name: "wordCount", source: "Article.body" }],
                    constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
                    acceptanceCriteria: ["文章详情页展示字数统计"],
                    verify: { commands: [{ command: "npm run test", required: true }] }
                  })
                },
                finish_reason: "stop"
              }
            ]
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
    });

    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    await waitForTaskStage(app, created.json().task.id, "skill_matched");
    const artifacts = await app.inject({ method: "GET", url: `/api/tasks/${created.json().task.id}/artifacts` });
    const events = await app.inject({ method: "GET", url: `/api/tasks/${created.json().task.id}/events` });

    expect(requests.map((request) => request.url)).toEqual([
      "http://primary-model.test/v1/chat/completions",
      "http://fallback-model.test/v1/chat/completions"
    ]);
    expect(requests.map((request) => request.body.model)).toEqual(["primary-model", "fallback-model"]);
    expect(artifacts.json().artifacts.find((artifact: { kind: string }) => artifact.kind === "dsl").payload.intent).toBe(
      "frontend.display_derived_field"
    );
    expect(JSON.stringify(events.json())).not.toContain("DSL fallback");
    await app.close();
  });

  it("derives clarification questions from a valid model DSL draft before finalization", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      dslModel: {
        complete: async () => ({
          content: JSON.stringify({
            schemaVersion: "vela.dsl.v1",
            intent: "frontend.add_tab",
            entity: "User",
            layers: ["frontend"],
            surfaces: [{ kind: "profile_page", route: "/profile/:username", componentHint: "Profile" }],
            fields: [{ name: "aboutMe", source: "User.bio" }],
            constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
            acceptanceCriteria: ["Profile 页面出现 About Me Tab"],
            verify: { commands: [{ command: "npm run build -w frontend", required: true }] }
          })
        })
      }
    });

    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "给个人主页加一个简介标签页" }
    });
    const artifacts = await app.inject({ method: "GET", url: `/api/tasks/${created.json().task.id}/artifacts` });
    const requirement = artifacts.json().artifacts.find((artifact: { kind: string }) => artifact.kind === "requirement").payload;
    const questionText = requirement.clarificationQuestions.map((question: string | { question: string }) => (typeof question === "string" ? question : question.question)).join("\n");

    expect(questionText).toContain("新增 Tab");
    expect(questionText).toContain("用户简介为空");
    expect(requirement.clarificationQuestions[0]).toMatchObject({
      slot: "tabLabel",
      options: [{ label: "About Me", description: "推荐默认值", recommended: true }],
      custom: true
    });
    await app.close();
  });

  it("creates a task from a raw requirement and exposes Vela artifacts through the task view", async () => {
    const app = buildApiApp({ databasePath: ":memory:" });

    const response = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计，展示在正文下方" }
    });

    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.task.stage).toBe("created");
    expect(body.artifacts).toEqual([]);
    await waitForTaskStage(app, body.task.id, "skill_matched");
    const artifacts = await app.inject({ method: "GET", url: `/api/tasks/${body.task.id}/artifacts` });
    expect(artifacts.json().artifacts.map((artifact: { kind: string }) => artifact.kind)).toEqual(
      expect.arrayContaining(["requirement", "requirement_boundary_claims", "dsl", "skill_match"])
    );
    expect(JSON.stringify(body)).not.toContain("opencode");
    await app.close();
  });

  it("lists recent tasks for the home page without raw runtime state", async () => {
    const app = buildApiApp({ databasePath: ":memory:" });

    await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计，展示在正文下方" }
    });
    const response = await app.inject({ method: "GET", url: "/api/tasks" });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.tasks).toHaveLength(1);
    expect(body.total).toBe(1);
    expect(body.tasks[0].title).toBe("文章详情页新增字数统计，展示在正文下方");
    expect(JSON.stringify(body)).not.toContain("opencode");
    expect(JSON.stringify(body)).not.toContain("GITHUB_TOKEN");
    await app.close();
  });

  it("archives tasks out of the default list and restores them from the archive view", async () => {
    const app = buildApiApp({ databasePath: ":memory:" });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    const archived = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/archive` });
    const archivedAgain = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/archive` });
    const activeList = await app.inject({ method: "GET", url: "/api/tasks" });
    const archiveList = await app.inject({ method: "GET", url: "/api/tasks?view=archived" });
    const restored = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/unarchive` });
    const restoredAgain = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/unarchive` });
    const restoredList = await app.inject({ method: "GET", url: "/api/tasks" });

    expect(archived.statusCode).toBe(200);
    expect(archived.json().task.stage).toEqual(expect.any(String));
    expect(archived.json().task.archivedAt).toEqual(expect.any(String));
    expect(archivedAgain.statusCode).toBe(200);
    expect(archivedAgain.json().task.archivedAt).toBe(archived.json().task.archivedAt);
    expect(activeList.json().tasks).toEqual([]);
    expect(archiveList.json().tasks).toEqual([expect.objectContaining({ id: taskId, archivedAt: expect.any(String) })]);
    expect(restored.statusCode).toBe(200);
    expect(restored.json().task.archivedAt).toBeNull();
    expect(restoredAgain.statusCode).toBe(200);
    expect(restoredAgain.json().task.archivedAt).toBeNull();
    expect(restoredList.json().tasks).toEqual([expect.objectContaining({ id: taskId, archivedAt: null })]);
    await app.close();
  });

  it("returns task view totals so archive rows cannot look unchanged by page backfill", async () => {
    const app = buildApiApp({ databasePath: ":memory:" });
    const createdIds: string[] = [];

    for (let index = 0; index < 22; index += 1) {
      const created = await app.inject({
        method: "POST",
        url: "/api/tasks",
        payload: { requirement: `归档分页测试 ${index}` }
      });
      createdIds.push(created.json().task.id);
      await app.inject({ method: "POST", url: `/api/tasks/${created.json().task.id}/archive` });
    }

    const beforeRestore = await app.inject({ method: "GET", url: "/api/tasks?view=archived" });
    await app.inject({ method: "POST", url: `/api/tasks/${createdIds[0]}/unarchive` });
    const afterRestore = await app.inject({ method: "GET", url: "/api/tasks?view=archived" });

    expect(beforeRestore.json().tasks).toHaveLength(20);
    expect(beforeRestore.json().total).toBe(22);
    expect(afterRestore.json().tasks).toHaveLength(20);
    expect(afterRestore.json().total).toBe(21);
    await app.close();
  });

  it("exposes task events and artifact payloads without raw OpenCode control state", async () => {
    const app = buildApiApp({ databasePath: ":memory:" });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "Popular Tags 侧边栏前 5 个打标高亮" }
    });
    const taskId = created.json().task.id;

    const task = await app.inject({ method: "GET", url: `/api/tasks/${taskId}` });
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });
    const artifacts = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/artifacts` });

    expect(task.statusCode).toBe(200);
    expect(events.json().events.map((event: { type: string }) => event.type)).toContain("message_received");
    const dsl = artifacts.json().artifacts.find((artifact: { kind: string }) => artifact.kind === "dsl")?.payload;
    expect(dsl.intent).toBe("frontend.highlight_list_items");
    expect(JSON.stringify(task.json())).not.toContain("GITHUB_TOKEN");
    await app.close();
  });

  it("returns a recoverable 404 contract for unknown tasks", async () => {
    const app = buildApiApp({ databasePath: ":memory:" });

    const response = await app.inject({ method: "GET", url: "/api/tasks/missing" });
    const snapshot = await app.inject({ method: "GET", url: "/api/tasks/missing/snapshot" });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "task not found", code: "TASK_NOT_FOUND", redirectTo: "/" });
    expect(snapshot.statusCode).toBe(404);
    expect(snapshot.json()).toEqual({ error: "task not found", code: "TASK_NOT_FOUND", redirectTo: "/" });
    await app.close();
  });

  it("accepts steering messages through the Vela API without exposing raw OpenCode", async () => {
    const app = buildApiApp({ databasePath: ":memory:" });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    const response = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/messages`,
      payload: { message: "把字数显示改成中文格式" }
    });
    const steerAlias = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/steer`,
      payload: { message: "保留正文下方位置" }
    });
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });

    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({ accepted: true, forwardedToExecution: false });
    expect(steerAlias.statusCode).toBe(202);
    expect(events.json().events.map((event: { payload: { message?: string } }) => event.payload.message)).toContain(
      "把字数显示改成中文格式"
    );
    expect(JSON.stringify(response.json())).not.toContain("4096");
    await app.close();
  });

  it("normalizes OpenCode runtime tool events into public Vela task events", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => ({
        schemaVersion: "vela.runtime_binding.v1",
        id: `runtime-${task.id}`,
        taskId: task.id,
        worktree: {
          id: `worktree-${task.id}`,
          path: "/tmp/vela-worktree",
          branch: `vela/${task.id}`,
          baseSha: "base"
        },
        runtime: {
          kind: "opencode",
          status: "executing",
          ownership: "attached",
          primarySessionRef: {
            provider: "opencode",
            rawId: "ses_1",
            serverUrl: "http://127.0.0.1:4096"
          }
        },
        createdAt: now,
        updatedAt: now
      })
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    const response = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: {
        directory: "/tmp/vela-worktree",
        payload: {
          type: "message.part.updated",
          properties: {
            part: {
              sessionID: "ses_1",
              type: "tool",
              tool: "bash",
              callID: "call_1",
              state: { status: "completed", title: "pnpm test", input: { command: "pnpm test" } }
            }
          }
        }
      }
    });
    const noise = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: {
        directory: "/tmp/vela-worktree",
        payload: {
          type: "session.status",
          properties: {
            sessionID: "ses_1",
            status: { type: "idle" }
          }
        }
      }
    });
    const internalPrompt = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: {
        directory: "/tmp/vela-worktree",
        payload: {
          type: "message.part.updated",
          properties: {
            part: {
              sessionID: "ses_1",
              type: "text",
              text: "You are executing a Vela PM-to-PR task in the configured git worktree.\n\nExecution contract: {...}\n\nDelivery plan: {...}"
            }
          }
        }
      }
    });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const stream = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/stream` });
    const transcriptText = JSON.stringify(snapshot.json().transcript);
    const snapshotText = JSON.stringify(snapshot.json());

    expect(response.statusCode).toBe(202);
    expect(noise.statusCode).toBe(202);
    expect(internalPrompt.statusCode).toBe(202);
    expect(snapshot.json().events).toContainEqual(
      expect.objectContaining({
        type: "runtime_event",
        payload: expect.objectContaining({
          subtype: "runtime.tool.completed",
          opencodeEventType: "message.part.updated",
          toolCallId: "call_1",
	          tool: "bash",
	          title: "pnpm test",
	          command: "pnpm test",
	          status: "completed"
	        })
	      })
	    );
    expect(snapshot.json().logs.lines).toEqual(expect.arrayContaining([expect.stringContaining("message.part.updated bash pnpm test")]));
    expect(snapshot.json().logs.lines).toEqual(expect.arrayContaining([expect.stringContaining("runtime.session.status")]));
    expect(snapshot.json().runtimeTimeline).toEqual([
      expect.objectContaining({
        kind: "tool",
        title: "pnpm test",
        tool: "bash",
        command: "pnpm test",
        status: "completed"
      })
    ]);
    expect(JSON.stringify(snapshot.json().runtimeTimeline)).not.toContain("message.part.updated");
    expect(JSON.stringify(snapshot.json().runtimeTimeline)).not.toContain("runtime.session.status");
    expect(transcriptText).toContain("message.part.updated bash pnpm test");
    expect(transcriptText).not.toContain("runtime.session.status");
	    expect(snapshotText).not.toContain("You are executing a Vela PM-to-PR task");
	    expect(snapshotText).not.toContain("Execution contract");
	    expect(snapshotText).not.toContain("\"input\"");
	    expect(stream.body).toContain("event: runtime_event");
	    expect(stream.body).toContain("runtime.tool.completed");
    await app.close();
  });

  it("normalizes real OpenCode session.next tool events into public logs and SSE", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => ({
        schemaVersion: "vela.runtime_binding.v1",
        id: `runtime-${task.id}`,
        taskId: task.id,
        worktree: {
          id: `worktree-${task.id}`,
          path: "/tmp/vela-worktree",
          branch: `vela/${task.id}`,
          baseSha: "base"
        },
        runtime: {
          kind: "opencode",
          status: "executing",
          ownership: "attached",
          primarySessionRef: {
            provider: "opencode",
            rawId: "ses_1",
            serverUrl: "http://127.0.0.1:4096"
          }
        },
        createdAt: now,
        updatedAt: now
      })
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    const response = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: {
        directory: "/tmp/vela-worktree",
        payload: {
          type: "session.next.tool.called",
          properties: {
            sessionID: "ses_1",
            callID: "call_read_1",
            name: "read",
            input: { filePath: "frontend/src/routes/Article/Article.jsx" },
            provider: "local",
            timestamp: 1779610000000
          }
        }
      }
    });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const stream = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/stream` });

    expect(response.statusCode).toBe(202);
    expect(snapshot.json().events).toContainEqual(
      expect.objectContaining({
        type: "runtime_event",
        payload: expect.objectContaining({
          subtype: "runtime.tool.called",
          opencodeEventType: "session.next.tool.called",
          toolCallId: "call_read_1",
	          tool: "read",
	          title: "frontend/src/routes/Article/Article.jsx",
	          filePath: "frontend/src/routes/Article/Article.jsx",
	          status: "running"
	        })
	      })
	    );
    expect(snapshot.json().logs.lines).toEqual(
      expect.arrayContaining([expect.stringContaining("session.next.tool.called read frontend/src/routes/Article/Article.jsx")])
    );
	    expect(stream.body).toContain("session.next.tool.called");
	    expect(stream.body).toContain("frontend/src/routes/Article/Article.jsx");
	    expect(JSON.stringify(snapshot.json())).not.toContain("127.0.0.1:4096");
	    expect(JSON.stringify(snapshot.json())).not.toContain("\"input\"");
	    await app.close();
	  });

  it("projects runtime binding as a Vela task snapshot and routes controls through the backend adapter", async () => {
    const runtimeCalls: Array<{ kind: string; sessionId: string; message?: string; delivery?: string; reply?: string; permissionId?: string }> = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => ({
        schemaVersion: "vela.runtime_binding.v1",
        id: `runtime-${task.id}`,
        taskId: task.id,
        worktree: {
          id: `worktree-${task.id}`,
          path: `/tmp/vela/${task.id}`,
          branch: `vela/${task.id}`,
          baseSha: "base"
        },
        runtime: {
          kind: "opencode",
          status: "executing",
          ownership: "managed",
          serverProcessRef: {
            provider: "opencode-server",
            rawId: "pid:1234",
            serverUrl: "http://127.0.0.1:4096"
          },
          primarySessionRef: {
            provider: "opencode",
            rawId: "ses_primary_secret",
            serverUrl: "http://127.0.0.1:4096"
          }
        },
        createdAt: now,
        updatedAt: now
      }),
      runtimeAdapter: {
        steer: async (binding, message, delivery) => {
          runtimeCalls.push({ kind: "steer", sessionId: binding.runtime.primarySessionRef.rawId, message, delivery });
        },
        abort: async (binding) => {
          runtimeCalls.push({ kind: "abort", sessionId: binding.runtime.primarySessionRef.rawId });
          return true;
        },
        respondPermission: async (binding, _permissionId, input) => {
          runtimeCalls.push({ kind: "permission", sessionId: binding.runtime.primarySessionRef.rawId, reply: input.reply });
        }
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const steer = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/steer`,
      payload: { message: "只改 Article 组件" }
    });
    const abort = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/abort` });

    expect(snapshot.statusCode).toBe(200);
    expect(snapshot.json().runtime).toMatchObject({
      status: "executing",
      worktree: { branch: `vela/${taskId}` },
      currentAttemptId: null,
      attempts: [],
      controls: { canSteer: true, canStop: false, canCreatePr: false }
    });
    expect(JSON.stringify(snapshot.json())).not.toContain("ses_primary_secret");
    expect(JSON.stringify(snapshot.json())).not.toContain("127.0.0.1:4096");
    expect(steer.statusCode).toBe(202);
    expect(steer.json()).toEqual({ accepted: true, forwardedToExecution: true });
    expect(abort.statusCode).toBe(200);
    expect(runtimeCalls).toEqual([
      { kind: "steer", sessionId: "ses_primary_secret", message: "只改 Article 组件", delivery: "deferred" },
      { kind: "abort", sessionId: "ses_primary_secret" }
    ]);
    await app.close();
  });

  it("normalizes OpenCode permission events and streams only Vela-safe frames", async () => {
    const runtimeCalls: Array<{ permissionId: string; reply: string; message?: string }> = [];
    let binding: ReturnType<typeof runtimeBindingForTask> | undefined;
    const databasePath = join(mkdtempSync(join(tmpdir(), "vela-api-")), "vela.sqlite");
    const app = buildApiApp({
      databasePath,
      bindRuntime: ({ task, now }) => {
        binding = runtimeBindingForTask(task.id, now);
        return binding;
      },
      runtimeAdapter: {
        steer: async () => undefined,
        abort: async () => true,
        respondPermission: async (_binding, permissionId, input) => {
          runtimeCalls.push({ permissionId, ...input });
        }
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    const ingested = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: {
        directory: binding?.worktree.path,
        payload: {
          type: "permission.asked",
          properties: {
            id: "perm_backend_secret",
            sessionID: "ses_primary_secret",
            permission: "bash",
            patterns: ["git push"],
            always: ["git push *"],
            metadata: { command: "git push origin main" }
          }
        }
      }
    });
    const permissions = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/permissions` });
    const publicPermissionId = permissions.json().permissions[0].id;
    const blocked = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });
    const resolved = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/permissions`,
      payload: { permissionId: publicPermissionId, decision: "allow" }
    });
    const afterResolved = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const afterResolvedPermissions = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/permissions` });
    const repeatedResolve = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/permissions`,
      payload: { permissionId: publicPermissionId, decision: "allow" }
    });
    const stream = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/stream` });

    expect(ingested.statusCode).toBe(202);
    expect(permissions.json().permissions).toEqual([
      {
        id: publicPermissionId,
        title: "bash",
        command: "git push origin main",
        risk: "git push",
        patterns: ["git push"],
        always: ["git push *"]
      }
    ]);
    expect(blocked.json().blockingInteraction).toMatchObject({
      kind: "permission",
      source: "opencode_runtime",
      permission: {
        id: publicPermissionId,
        title: "bash",
        command: "git push origin main",
        patterns: ["git push"],
        always: ["git push *"]
      }
    });
    expect(resolved.statusCode).toBe(200);
    expect(afterResolved.json().task.stage).toBe("executing");
    expect(afterResolvedPermissions.json().permissions).toEqual([]);
    expect(repeatedResolve.statusCode).toBe(200);
    expect(repeatedResolve.json()).toMatchObject({ accepted: false, alreadyResolved: true });
    expect(runtimeCalls).toEqual([{ permissionId: "perm_backend_secret", reply: "once" }]);
    expect(stream.headers["content-type"]).toContain("text/event-stream");
    expect(stream.body).toContain("event: permission_requested");
    expect(stream.body).toContain('"patterns":["git push"]');
    expect(stream.body).toContain("event: task_stage_changed");
    expect(JSON.stringify(events.json())).not.toContain("perm_backend_secret");
    expect(JSON.stringify(events.json())).not.toContain("ses_primary_secret");
    expect(stream.body).not.toContain("perm_backend_secret");
    expect(stream.body).not.toContain("ses_primary_secret");
    await app.close();

    const storage = createSqliteStorage({ databasePath });
    storage.migrate();
    expect(storage.listPermissionRequests(taskId)).toEqual([
      expect.objectContaining({
        id: publicPermissionId,
        taskId,
        backendPermissionId: "perm_backend_secret",
        tool: "bash",
        inputSummary: "git push origin main",
        riskLevel: "git push",
        status: "resolved",
        response: "once"
      })
    ]);
    storage.close();
  });

  it("forwards native OpenCode permission always and reject feedback replies", async () => {
    const runtimeCalls: Array<{ permissionId: string; reply: string; message?: string }> = [];
    let binding: ReturnType<typeof runtimeBindingForTask> | undefined;
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => {
        binding = runtimeBindingForTask(task.id, now);
        return binding;
      },
      runtimeAdapter: {
        steer: async () => undefined,
        abort: async () => true,
        respondPermission: async (_binding, permissionId, input) => {
          runtimeCalls.push({ permissionId, ...input });
        }
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: {
        directory: binding?.worktree.path,
        payload: {
          type: "permission.asked",
          properties: {
            id: "perm_always_backend",
            sessionID: "ses_primary_secret",
            permission: "bash",
            patterns: ["git push origin main"],
            always: ["git push *"],
            metadata: { command: "git push origin main" }
          }
        }
      }
    });
    const firstPermission = (await app.inject({ method: "GET", url: `/api/tasks/${taskId}/permissions` })).json().permissions[0];
    const always = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/permissions`,
      payload: { permissionId: firstPermission.id, reply: "always" }
    });

    await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: {
        directory: binding?.worktree.path,
        payload: {
          type: "permission.asked",
          properties: {
            id: "perm_reject_backend",
            sessionID: "ses_primary_secret",
            permission: "bash",
            patterns: ["rm -rf dist"],
            always: ["rm *"],
            metadata: { command: "rm -rf dist" }
          }
        }
      }
    });
    const secondPermission = (await app.inject({ method: "GET", url: `/api/tasks/${taskId}/permissions` })).json().permissions[0];
    const rejected = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/permissions`,
      payload: { permissionId: secondPermission.id, reply: "reject", message: "不要删除构建产物，改用安全清理命令" }
    });

    expect(always.statusCode).toBe(200);
    expect(rejected.statusCode).toBe(200);
    expect(runtimeCalls).toEqual([
      { permissionId: "perm_always_backend", reply: "always" },
      { permissionId: "perm_reject_backend", reply: "reject", message: "不要删除构建产物，改用安全清理命令" }
    ]);
    await app.close();
  });

  it("normalizes OpenCode question events into frontend-ready clarification frames", async () => {
    let binding: ReturnType<typeof runtimeBindingForTask> | undefined;
    const runtimeCalls: Array<{ questionId: string; answers?: string[][]; rejected?: true }> = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => {
        binding = runtimeBindingForTask(task.id, now);
        return binding;
      },
      runtimeAdapter: {
        steer: async () => undefined,
        abort: async () => true,
        respondPermission: async () => undefined,
        respondQuestion: async (_binding, questionId, answers) => {
          runtimeCalls.push({ questionId, answers });
        },
        rejectQuestion: async (_binding, questionId) => {
          runtimeCalls.push({ questionId, rejected: true });
        }
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    const ingested = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: {
        directory: binding?.worktree.path,
        payload: {
          type: "question.asked",
          properties: {
            id: "que_backend_secret",
            sessionID: "ses_primary_secret",
            questions: [
              {
                header: "Scope",
                question: "哪些页面需要改？",
                options: [
                  { label: "Article", description: "文章详情页" },
                  { label: "Profile", description: "个人页" }
                ],
                multiple: true,
                custom: true
              }
            ],
            tool: { callID: "call_question_1" }
          }
        }
      }
    });
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });
    const questionEvent = events
      .json()
      .events.find((event: { type: string; payload: Record<string, unknown> }) => event.type === "message_received" && event.payload.subtype === "question_requested");
    const publicQuestionId = questionEvent.payload.questionId;
    const blocked = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const answered = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/questions`,
      payload: { questionId: publicQuestionId, answers: [["Article", "自定义范围"]] }
    });
    const repeatedAnswer = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/questions`,
      payload: { questionId: publicQuestionId, answers: [["Profile"]] }
    });
    const stream = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/stream` });

    expect(ingested.statusCode).toBe(202);
    expect(blocked.json().blockingInteraction).toMatchObject({
      kind: "question",
      source: "opencode_runtime",
      question: {
        answerMode: "runtime_question",
        questionId: publicQuestionId,
        questions: [
          {
            header: "Scope",
            question: "哪些页面需要改？",
            options: [
              { label: "Article", description: "文章详情页" },
              { label: "Profile", description: "个人页" }
            ],
            multiple: true,
            custom: true
          }
        ]
      }
    });
    expect(answered.statusCode).toBe(200);
    expect(repeatedAnswer.statusCode).toBe(200);
    expect(repeatedAnswer.json()).toMatchObject({ accepted: false, alreadyResolved: true });
    expect(runtimeCalls).toEqual([{ questionId: "que_backend_secret", answers: [["Article", "自定义范围"]] }]);
    expect(events.json().events).toContainEqual(
      expect.objectContaining({
        type: "message_received",
        payload: expect.objectContaining({
          subtype: "question_requested",
          questionId: publicQuestionId,
          questions: [
            {
              header: "Scope",
              question: "哪些页面需要改？",
              options: [
                { label: "Article", description: "文章详情页" },
                { label: "Profile", description: "个人页" }
              ],
              multiple: true,
              custom: true
            }
          ]
        })
      })
    );
    expect(stream.body).toContain("event: question_requested");
    expect(stream.body).toContain("event: question_answered");
    expect(stream.body).toContain("哪些页面需要改？");
    expect(stream.body).not.toContain("ses_primary_secret");
    expect(stream.body).not.toContain("que_backend_secret");
    await app.close();
  });

  it("persists OpenCode question request lifecycle records across answer resolution", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-api-question-lifecycle-"));
    const databasePath = join(root, "vela.db");
    let binding: ReturnType<typeof runtimeBindingForTask> | undefined;
    const app = buildApiApp({
      databasePath,
      bindRuntime: ({ task, now }) => {
        binding = runtimeBindingForTask(task.id, now);
        return binding;
      },
      runtimeAdapter: {
        steer: async () => undefined,
        abort: async () => true,
        respondPermission: async () => undefined,
        respondQuestion: async () => undefined
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: {
        directory: binding?.worktree.path,
        payload: {
          type: "question.asked",
          properties: {
            id: "que_backend_secret",
            sessionID: "ses_primary_secret",
            questions: [{ header: "Scope", question: "哪些页面需要改？", options: [{ label: "Article", description: "文章详情页" }] }]
          }
        }
      }
    });
    const pendingStore = createSqliteStorage({ databasePath });
    pendingStore.migrate();
    const [pendingQuestion] = pendingStore.listQuestionRequests(taskId);
    pendingStore.close();

    const answered = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/questions`,
      payload: { questionId: pendingQuestion?.id, answers: [["Article"]] }
    });
    await app.close();

    const resolvedStore = createSqliteStorage({ databasePath });
    resolvedStore.migrate();
    const [resolvedQuestion] = resolvedStore.listQuestionRequests(taskId);
    resolvedStore.close();

    expect(answered.statusCode).toBe(200);
    expect(pendingQuestion).toMatchObject({
      taskId,
      backendQuestionId: "que_backend_secret",
      status: "pending",
      payload: {
        questions: [{ header: "Scope", question: "哪些页面需要改？", options: [{ label: "Article", description: "文章详情页" }] }]
      }
    });
    expect(resolvedQuestion).toMatchObject({
      id: pendingQuestion?.id,
      status: "answered",
      answers: [["Article"]]
    });
    expect(JSON.stringify(resolvedQuestion)).not.toContain("ses_primary_secret");
  });

  it("rejects native OpenCode question requests through the runtime adapter", async () => {
    const runtimeCalls: Array<{ questionId: string; rejected?: true }> = [];
    let binding: ReturnType<typeof runtimeBindingForTask> | undefined;
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => {
        binding = runtimeBindingForTask(task.id, now);
        return binding;
      },
      runtimeAdapter: {
        steer: async () => undefined,
        abort: async () => true,
        respondPermission: async () => undefined,
        respondQuestion: async () => undefined,
        rejectQuestion: async (_binding, questionId) => {
          runtimeCalls.push({ questionId, rejected: true });
        }
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: {
        directory: binding?.worktree.path,
        payload: {
          type: "question.asked",
          properties: {
            id: "que_backend_secret",
            sessionID: "ses_primary_secret",
            questions: [{ header: "Scope", question: "哪些页面需要改？", options: [{ label: "Article", description: "文章详情页" }] }]
          }
        }
      }
    });
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });
    const questionEvent = events
      .json()
      .events.find((event: { type: string; payload: Record<string, unknown> }) => event.type === "message_received" && event.payload.subtype === "question_requested");

    const rejected = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/questions/${questionEvent.payload.questionId}/reject`
    });
    const repeatedReject = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/questions/${questionEvent.payload.questionId}/reject`
    });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const stream = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/stream` });

    expect(rejected.statusCode).toBe(200);
    expect(repeatedReject.statusCode).toBe(200);
    expect(repeatedReject.json()).toMatchObject({ accepted: false, alreadyResolved: true });
    expect(runtimeCalls).toEqual([{ questionId: "que_backend_secret", rejected: true }]);
    expect(JSON.stringify(snapshot.json().transcript)).not.toContain("data-question-id");
    expect(stream.body).toContain("event: question_rejected");
    expect(stream.body).toContain(String(questionEvent.payload.questionId));
    expect(stream.body).not.toContain("que_backend_secret");
    await app.close();
  });

  it("recovers pending OpenCode permissions from the runtime adapter on reconnect", async () => {
    const runtimeCalls: Array<{ permissionId: string; reply: string }> = [];
    let binding: ReturnType<typeof runtimeBindingForTask> | undefined;
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => {
        binding = runtimeBindingForTask(task.id, now);
        return binding;
      },
      runtimeAdapter: {
        steer: async () => undefined,
        abort: async () => true,
        listPermissions: async () => [
          {
            id: "perm_recovered_secret",
            sessionID: "ses_primary_secret",
            permission: "bash",
            patterns: ["git push"],
            metadata: { command: "git push origin main" },
            always: ["git push *"]
          }
        ],
        listQuestions: async () => [],
        respondPermission: async (_binding, permissionId, input) => {
          runtimeCalls.push({ permissionId, reply: input.reply });
        }
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    const firstSnapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const secondSnapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const permissions = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/permissions` });
    const publicPermissionId = firstSnapshot.json().blockingInteraction.permission.id;
    const resolved = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/permissions`,
      payload: { permissionId: publicPermissionId, reply: "once" }
    });

    expect(binding?.runtime.primarySessionRef.rawId).toBe("ses_primary_secret");
    expect(firstSnapshot.json().task.stage).toBe("waiting_permission");
    expect(firstSnapshot.json().blockingInteraction).toMatchObject({
      kind: "permission",
      permission: {
        id: publicPermissionId,
        title: "bash",
        command: "git push origin main",
        patterns: ["git push"],
        always: ["git push *"]
      }
    });
    expect(secondSnapshot.json().blockingInteraction.permission.id).toBe(publicPermissionId);
    expect(permissions.json().permissions).toHaveLength(1);
    expect(JSON.stringify(firstSnapshot.json())).not.toContain("perm_recovered_secret");
    expect(JSON.stringify(firstSnapshot.json())).not.toContain("ses_primary_secret");
    expect(resolved.statusCode).toBe(200);
    expect(runtimeCalls).toEqual([{ permissionId: "perm_recovered_secret", reply: "once" }]);
    await app.close();
  });

  it("recovers pending OpenCode questions from the runtime adapter on reconnect", async () => {
    const runtimeCalls: Array<{ questionId: string; answers: string[][] }> = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now),
      runtimeAdapter: {
        steer: async () => undefined,
        abort: async () => true,
        listPermissions: async () => [],
        listQuestions: async () => [
          {
            id: "que_recovered_secret",
            sessionID: "ses_primary_secret",
            questions: [
              {
                header: "Scope",
                question: "哪些页面需要改？",
                options: [{ label: "Article", description: "文章详情页" }],
                multiple: false,
                custom: true
              }
            ]
          }
        ],
        respondPermission: async () => undefined,
        respondQuestion: async (_binding, questionId, answers) => {
          runtimeCalls.push({ questionId, answers });
        }
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    const firstSnapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });
    const publicQuestionId = firstSnapshot.json().blockingInteraction.question.questionId;
    const answered = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/questions`,
      payload: { questionId: publicQuestionId, answers: [["Article"]] }
    });

    expect(firstSnapshot.json().blockingInteraction).toMatchObject({
      kind: "question",
      question: {
        answerMode: "runtime_question",
        questionId: publicQuestionId,
        questions: [
          {
            header: "Scope",
            question: "哪些页面需要改？",
            options: [{ label: "Article", description: "文章详情页" }],
            multiple: false,
            custom: true
          }
        ]
      }
    });
    expect(
      events
        .json()
        .events.filter((event: { type: string; payload: Record<string, unknown> }) => event.type === "message_received" && event.payload.subtype === "question_requested")
    ).toHaveLength(1);
    expect(JSON.stringify(firstSnapshot.json())).not.toContain("que_recovered_secret");
    expect(JSON.stringify(firstSnapshot.json())).not.toContain("ses_primary_secret");
    expect(answered.statusCode).toBe(200);
    expect(runtimeCalls).toEqual([{ questionId: "que_recovered_secret", answers: [["Article"]] }]);
    await app.close();
  });

  it("rejects OpenCode events that do not match the task runtime binding", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now)
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    const wrongDirectory = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: {
        directory: "/tmp/other-task",
        payload: { type: "session.updated", properties: { sessionID: "ses_primary_secret" } }
      }
    });
    const wrongSession = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: {
        directory: `/tmp/vela/${taskId}`,
        payload: { type: "permission.asked", properties: { id: "perm_1", sessionID: "ses_other", permission: "bash" } }
      }
    });
    const wrongAttempt = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/runtime-events`,
      payload: {
        directory: `/tmp/vela/${taskId}`,
        payload: {
          type: "session.updated",
          properties: { sessionID: "ses_primary_secret", executionRunId: "execution-stale" }
        }
      }
    });
    const permissions = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/permissions` });

    expect(wrongDirectory.statusCode).toBe(409);
    expect(wrongSession.statusCode).toBe(409);
    expect(wrongAttempt.statusCode).toBe(409);
    expect(permissions.json().permissions).toEqual([]);
    await app.close();
  });

  it("falls back to killing the task runtime when graceful abort fails", async () => {
    const runtimeCalls: string[] = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now),
      runtimeAdapter: {
        steer: async () => undefined,
        abort: async () => {
          runtimeCalls.push("abort");
          return false;
        },
        kill: async () => {
          runtimeCalls.push("kill");
        },
        respondPermission: async () => undefined
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    const response = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/abort` });

    expect(response.statusCode).toBe(200);
    expect(response.json().task.stage).toBe("cancelled");
    expect(runtimeCalls).toEqual(["abort", "kill"]);
    await app.close();
  });

  it("does not kill an attached OpenCode server when graceful abort fails", async () => {
    const runtimeCalls: string[] = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => ({
        ...runtimeBindingForTask(task.id, now),
        runtime: {
          ...runtimeBindingForTask(task.id, now).runtime,
          ownership: "attached" as const
        }
      }),
      runtimeAdapter: {
        steer: async () => undefined,
        abort: async () => {
          runtimeCalls.push("abort");
          return false;
        },
        kill: async () => {
          runtimeCalls.push("kill");
        },
        respondPermission: async () => undefined
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    const response = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/abort` });

    expect(response.statusCode).toBe(200);
    expect(runtimeCalls).toEqual(["abort"]);
    await app.close();
  });

  it("gates execution until clarification answers are recorded and the delivery plan is accepted", async () => {
    const runtimeCalls: string[] = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now),
      runtimeAdapter: {
        steer: async () => {
          runtimeCalls.push("steer");
        },
        abort: async () => true,
        respondPermission: async () => undefined
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    const earlySteer = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/steer`,
      payload: { message: "先开始写" }
    });
    const clarified = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/clarifications`,
      payload: {
        answers: [
          { slot: "placement", value: "正文下方" },
          { slot: "emptyBodyBehavior", value: "正文为空时显示 0 字" }
        ]
      }
    });
    const blockedAbort = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/abort` });
    await waitForTaskStage(app, taskId, "waiting_user");
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });
    const artifacts = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/artifacts` });
    const accepted = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/plan/accept` });
    const executionSteer = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/steer`,
      payload: { message: "按已确认计划执行" }
    });

    expect(created.statusCode).toBe(201);
    expect(created.json().task.stage).toBe("created");
    expect(created.json().artifacts).toEqual([]);
    expect(earlySteer.json()).toEqual({ accepted: true, forwardedToExecution: false });
    expect(clarified.statusCode).toBe(202);
    expect(clarified.json().task.stage).toBe("requirement_ready");
    expect(JSON.stringify(events.json())).toContain("frontend/src/routes/Article/Article.jsx");
    expect(artifacts.json().artifacts.map((artifact: { kind: string }) => artifact.kind)).toEqual(
      expect.arrayContaining(["requirement", "requirement_boundary_claims", "dsl", "skill_match", "context_manifest", "delivery_plan"])
    );
    const waitingSnapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    expect(waitingSnapshot.json().plan).toMatchObject({
      goal: expect.stringContaining("文章详情页新增字数统计"),
      files: expect.arrayContaining(["frontend/src/routes/Article/Article.jsx"]),
      steps: expect.arrayContaining([expect.any(String)]),
      verifyCommands: expect.arrayContaining([expect.any(String)]),
      risks: expect.any(Array)
    });
    expect(JSON.stringify(waitingSnapshot.json().artifacts)).not.toContain("payload");
    expect(blockedAbort.statusCode).toBe(409);
    expect(accepted.statusCode).toBe(202);
    expect(accepted.json().task.stage).toBe("executing");
    expect(executionSteer.json()).toEqual({ accepted: true, forwardedToExecution: true });
    expect(runtimeCalls).toEqual(["steer"]);
    await app.close();
  });

  it("exposes run without stop after plan acceptance before execution starts", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now)
    });
    const taskId = await createAcceptedPlanTask(app);

    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(snapshot.json().task.stage).toBe("executing");
    expect(snapshot.json().controls).toMatchObject({ canRun: true, canStop: false });
    expect(snapshot.json().runtime.controls).toMatchObject({ canStop: false });
    await app.close();
  });

  it("starts execution immediately when the delivery plan is accepted", async () => {
    let finishExecution: (() => void) | undefined;
    let executionStarted = false;
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now),
      runTask: ({ binding }) =>
        new Promise((resolve) => {
          executionStarted = true;
          finishExecution = () =>
            resolve({
              logs: ["started from accepted plan"],
              changeArtifact: {
                schemaVersion: "vela.change.v1",
                baseSha: binding.worktree.baseSha,
                headSha: "head",
                filesChanged: [
                  { path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" },
                  { path: "frontend/src/routes/Article/Article.test.jsx", changeType: "add" }
                ],
                diffSummary: "modified Article.jsx",
                patch: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n+full patch from run",
                forbiddenFilesTouched: [],
                riskFlags: [],
                auditStatus: "passed"
              },
              verifyReport: {
                schemaVersion: "vela.verify.v1",
                commands: [{ command: "pnpm test", cwd: binding.worktree.path, required: true, exitCode: 0, durationMs: 1, status: "passed" }],
                status: "passed"
              }
            });
        }),
      runtimeAdapter: {
        steer: async () => undefined,
        abort: async () => true,
        respondPermission: async () => undefined
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "clarifying");
    await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/clarifications`,
      payload: {
        answers: [
          { slot: "placement", value: "正文下方" },
          { slot: "emptyBodyBehavior", value: "正文为空时显示 0 字" }
        ]
      }
    });
    await waitForTaskStage(app, taskId, "waiting_user");

    const accepted = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/plan/accept` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(accepted.statusCode).toBe(202);
    expect(executionStarted).toBe(true);
    expect(snapshot.json().task.stage).toBe("executing");
    expect(snapshot.json().controls).toMatchObject({ canRun: false, canStop: true });
    expect(snapshot.json().runtime.attempts).toHaveLength(1);
    finishExecution?.();
    await waitForTaskStage(app, taskId, "pr_ready");
    const completedSnapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    expect(completedSnapshot.json().evidence.changedFiles).toEqual([
      "frontend/src/routes/Article/Article.jsx",
      "frontend/src/routes/Article/Article.test.jsx"
    ]);
    expect(completedSnapshot.json().diff).toMatchObject({
      files: ["frontend/src/routes/Article/Article.jsx", "frontend/src/routes/Article/Article.test.jsx"],
      unifiedDiff: expect.stringContaining("+full patch from run")
    });
    await app.close();
  });

  it("moves execution to needs_repair when production changes lack test evidence", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now),
      runTask: async ({ binding }) => ({
        logs: ["changed production only"],
        changeArtifact: {
          schemaVersion: "vela.change.v1",
          baseSha: binding.worktree.baseSha,
          headSha: "head",
          filesChanged: [{ path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" }],
          diffSummary: "changed Article only",
          patch: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n+production only",
          forbiddenFilesTouched: [],
          riskFlags: [],
          auditStatus: "passed"
        },
        verifyReport: {
          schemaVersion: "vela.verify.v1",
          commands: [{ command: "npm run test", cwd: binding.worktree.path, required: true, exitCode: 0, durationMs: 1, status: "passed" }],
          status: "passed"
        }
      })
    });
    const taskId = await createAcceptedPlanTask(app);

    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });
    await waitForTaskStage(app, taskId, "needs_repair");
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });

    expect(JSON.stringify(events.json())).toContain("delivery_evidence_failed");
    expect(JSON.stringify(events.json())).toContain("missing_behavior_test_change");
    await app.close();
  });

  it("moves execution to needs_plan_revision when a diff touches unplanned production files", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now),
      runTask: async ({ binding }) => ({
        logs: ["changed an unplanned backend file"],
        changeArtifact: {
          schemaVersion: "vela.change.v1",
          baseSha: binding.worktree.baseSha,
          headSha: "head",
          filesChanged: [
            { path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" },
            { path: "backend/controllers/articles.js", changeType: "modify" }
          ],
          diffSummary: "changed frontend and backend",
          patch: "diff --git a/backend/controllers/articles.js b/backend/controllers/articles.js\n+backend change",
          forbiddenFilesTouched: [],
          riskFlags: [],
          auditStatus: "passed"
        },
        verifyReport: {
          schemaVersion: "vela.verify.v1",
          commands: [{ command: "npm run test", cwd: binding.worktree.path, required: true, exitCode: 0, durationMs: 1, status: "passed" }],
          status: "passed"
        }
      })
    });
    const taskId = await createAcceptedPlanTask(app);

    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });
    await waitForTaskStage(app, taskId, "needs_plan_revision");
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });

    expect(JSON.stringify(events.json())).toContain("delivery_evidence_failed");
    expect(JSON.stringify(events.json())).toContain("unplanned_production_file_changed");
    await app.close();
  });

  it("rejects accepted plans that leak internal prompt scaffolding", async () => {
    let executionStarted = false;
    const root = mkdtempSync(join(tmpdir(), "vela-api-plan-quality-"));
    const databasePath = join(root, "vela.db");
    const app = buildApiApp({
      databasePath,
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now),
      runTask: async () => {
        executionStarted = true;
        throw new Error("runTask must not start when plan quality fails");
      }
    });
    const taskId = await createWaitingPlanTask(app);
    const storage = createSqliteStorage({ databasePath });
    storage.migrate();
    storage.saveArtifact({
      taskId,
      kind: "delivery_plan",
      payload: {
        schemaVersion: "vela.plan.v1",
        goal: "You are executing the accepted Vela plan",
        files: ["frontend/src/routes/Article/Article.jsx"],
        steps: ["Execute only the accepted delivery plan for this Vela task."],
        outOfScope: [],
        verifyCommands: [{ command: "npm run test", required: true }],
        risks: []
      }
    });

    const accepted = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/plan/accept` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });

    expect(accepted.statusCode).toBe(409);
    expect(accepted.json()).toMatchObject({
      error: "delivery plan failed quality gate",
      issues: expect.arrayContaining([expect.objectContaining({ code: "internal_prompt_leak" })])
    });
    expect(snapshot.json().task.stage).toBe("waiting_user");
    expect(JSON.stringify(events.json())).toContain("plan_quality_failed");
    expect(executionStarted).toBe(false);
    await app.close();
  });

  it("rejects accepted plans that are not backed by selected context evidence", async () => {
    let executionStarted = false;
    const root = mkdtempSync(join(tmpdir(), "vela-api-plan-evidence-"));
    const databasePath = join(root, "vela.db");
    const app = buildApiApp({
      databasePath,
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now),
      runTask: async () => {
        executionStarted = true;
        throw new Error("runTask must not start when context evidence is missing");
      }
    });
    const taskId = await createWaitingPlanTask(app);
    const storage = createSqliteStorage({ databasePath });
    storage.migrate();
    storage.saveArtifact({
      taskId,
      kind: "delivery_plan",
      payload: {
        schemaVersion: "vela.plan.v1",
        goal: "在个人主页展示 About Me Tab",
        files: ["frontend/src/routes/Profile/Profile.jsx"],
        steps: ["修改 Profile 页面 tab"],
        outOfScope: ["后端持久化字段"],
        verifyCommands: [{ command: "npm run test", required: true }],
        risks: []
      }
    });

    const accepted = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/plan/accept` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(accepted.statusCode).toBe(409);
    expect(accepted.json()).toMatchObject({
      error: "delivery plan failed quality gate",
      issues: expect.arrayContaining([expect.objectContaining({ code: "missing_context_evidence" })])
    });
    expect(snapshot.json().task.stage).toBe("waiting_user");
    expect(executionStarted).toBe(false);
    await app.close();
  });

  it("keeps the task in clarification when required slots are missing", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now)
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    const partial = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/clarifications`,
      payload: { answers: [{ slot: "placement", value: "正文下方" }] }
    });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(partial.statusCode).toBe(200);
    expect(partial.json().task.stage).toBe("clarifying");
    expect(partial.json().artifacts.map((artifact: { kind: string }) => artifact.kind)).toEqual(
      expect.arrayContaining(["requirement", "requirement_boundary_claims"])
    );
    expect(snapshot.json().blockingInteraction.question.questions).toEqual([
      expect.objectContaining({ slot: "emptyBodyBehavior" })
    ]);
    expect(JSON.stringify(snapshot.json().blockingInteraction)).not.toContain("placement");
    await app.close();
  });

  it("does not accept unrelated clarification slots as required answers", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now)
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    const unrelated = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/clarifications`,
      payload: { answers: [{ slot: "followup", value: "请按常规实现" }] }
    });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(unrelated.statusCode).toBe(200);
    expect(unrelated.json().task.stage).toBe("clarifying");
    expect(snapshot.json().blockingInteraction.question.questions.map((question: { slot: string }) => question.slot)).toEqual([
      "placement",
      "emptyBodyBehavior"
    ]);
    await app.close();
  });

  it("includes artifact status in streamed artifact_recorded frames", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now)
    });
    const taskId = await createAcceptedPlanTask(app);

    const stream = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/stream` });

    expect(stream.body).toContain("event: artifact_recorded");
    expect(stream.body).toContain('"kind":"context_manifest"');
    expect(stream.body).toContain('"status":"current"');
    await app.close();
  });

  it("runs the approved execution contract through the task runtime binding and is idempotent", async () => {
    let finishExecution: (() => void) | undefined;
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now),
      runTask: ({ executionContract, binding }) =>
        new Promise((resolve) => {
          finishExecution = () =>
            resolve({
              logs: [`prompt:${binding.runtime.primarySessionRef.rawId}:${executionContract.planArtifactId}`],
              changeArtifact: {
                schemaVersion: "vela.change.v1",
                baseSha: binding.worktree.baseSha,
                headSha: "head",
                filesChanged: [
                  { path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" },
                  { path: "frontend/src/routes/Article/Article.test.jsx", changeType: "add" }
                ],
                diffSummary: "modified Article.jsx",
                patch: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n+full patch from run",
                forbiddenFilesTouched: [],
                riskFlags: [],
                auditStatus: "passed"
              },
              verifyReport: {
                schemaVersion: "vela.verify.v1",
                commands: [{ command: "pnpm test", cwd: binding.worktree.path, required: true, exitCode: 0, durationMs: 1, status: "passed" }],
                status: "passed"
              }
            });
        }),
      runtimeAdapter: {
        steer: async () => undefined,
        abort: async () => true,
        respondPermission: async () => undefined
      }
    });
    const taskId = await createAcceptedPlanTask(app);

    const first = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });
    const second = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });
    let snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(first.statusCode).toBe(202);
    expect(first.json()).toMatchObject({ accepted: true, task: { stage: "executing" }, idempotent: true });
    expect(second.statusCode).toBe(202);
    expect(second.json().idempotent).toBe(true);
    expect(snapshot.json().task.stage).toBe("executing");
    expect(snapshot.json().controls).toMatchObject({ canRun: false, canStop: true });

    finishExecution?.();
    await waitForTaskStage(app, taskId, "pr_ready");
    const artifacts = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/artifacts` });
    snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(snapshot.json().task.stage).toBe("pr_ready");
    expect(artifacts.json().artifacts.map((artifact: { kind: string }) => artifact.kind)).toContain("opencode_execution");
    expect(artifacts.json().artifacts.map((artifact: { kind: string }) => artifact.kind)).toContain("change_artifact");
    expect(artifacts.json().artifacts.map((artifact: { kind: string }) => artifact.kind)).toContain("verify_report");
    const executionArtifact = artifacts.json().artifacts.find((artifact: { kind: string }) => artifact.kind === "opencode_execution");
    expect(executionArtifact.payload.executionPolicy).toMatchObject({
      source: "accepted_plan",
      plannedFiles: expect.arrayContaining([
        expect.objectContaining({ path: "frontend/src/routes/Article/Article.jsx", operation: "modify" })
      ]),
      safetyDenyGlobs: expect.arrayContaining([".git/**", "node_modules/**", "**/pnpm-lock.yaml"]),
      requiresPlanRevisionWhen: expect.arrayContaining(["touch_outside_planned_files"])
    });
    expect(executionArtifact.payload.executionPolicy.safetyDenyGlobs).not.toContain("backend/**");
    expect(executionArtifact.payload.runtime).toMatchObject({
      kind: "opencode",
      bindingId: `runtime-${taskId}`,
      worktreeId: `worktree-${taskId}`
    });
    expect(executionArtifact.payload.runtimePolicy).toEqual({
      permissionMode: "accept_edits_with_escalation",
      subagentPolicy: "disabled",
      eventScope: "primary_session"
    });
    expect(executionArtifact.payload.sourceArtifactVersions.plan.version).toBe(1);
    expect(executionArtifact.payload.skillContract).toMatchObject({
      id: "frontend-display-derived-field"
    });
    expect(executionArtifact.payload.skillContract.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(JSON.stringify(snapshot.json())).not.toContain("ses_primary_secret");
    await app.close();
  });

  it("does not cancel a task that finishes while abort is in flight", async () => {
    let finishExecution: (() => void) | undefined;
    let releaseAbort: (() => void) | undefined;
    let abortCalls = 0;
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now),
      runTask: ({ binding }) =>
        new Promise((resolve) => {
          finishExecution = () =>
            resolve({
              logs: ["completed while abort was waiting"],
              changeArtifact: {
                schemaVersion: "vela.change.v1",
                baseSha: binding.worktree.baseSha,
                headSha: "head",
                filesChanged: [
                  { path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" },
                  { path: "frontend/src/routes/Article/Article.test.jsx", changeType: "add" }
                ],
                diffSummary: "modified Article.jsx",
                patch: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n+finished before abort",
                forbiddenFilesTouched: [],
                riskFlags: [],
                auditStatus: "passed"
              },
              verifyReport: {
                schemaVersion: "vela.verify.v1",
                commands: [{ command: "pnpm test", cwd: binding.worktree.path, required: true, exitCode: 0, durationMs: 1, status: "passed" }],
                status: "passed"
              }
            });
        }),
      runtimeAdapter: {
        steer: async () => undefined,
        abort: async () => {
          abortCalls += 1;
          if (abortCalls === 1) {
            return true;
          }
          await new Promise<void>((resolve) => {
            releaseAbort = resolve;
          });
          return true;
        },
        respondPermission: async () => undefined
      }
    });
    const taskId = await createAcceptedPlanTask(app);

    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });
    const abortPromise = app.inject({ method: "POST", url: `/api/tasks/${taskId}/abort` });
    await waitForCondition(() => Boolean(releaseAbort), "abort adapter was not entered");
    finishExecution?.();
    await waitForTaskStage(app, taskId, "pr_ready");
    releaseAbort?.();
    const abort = await abortPromise;
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(abort.statusCode).toBe(200);
    expect(abort.json().task.stage).toBe("pr_ready");
    expect(snapshot.json().task.stage).toBe("pr_ready");
    await app.close();
  });

  it("reuses an already bound OpenCode primary session in the configured default runner", async () => {
    const worktree = createGitWorktreeFixture();
    const opencodeRequests: string[] = [];
    let statusPolls = 0;
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      githubEnv: {
        VELA_OPENCODE_SERVER_URL: "http://opencode.test",
        VELA_OPENCODE_RUN_TIMEOUT_MS: "10",
        VELA_OPENCODE_RUN_POLL_MS: "1"
      },
      bindRuntime: ({ task, now }) => ({
        ...runtimeBindingForTask(task.id, now),
        worktree: {
          id: `worktree-${task.id}`,
          path: worktree,
          branch: `vela/${task.id}`,
          baseSha: git(worktree, "rev-parse", "HEAD")
        },
        runtime: {
          ...runtimeBindingForTask(task.id, now).runtime,
          primarySessionRef: {
            provider: "opencode",
            rawId: "ses_bound_primary",
            serverUrl: "http://opencode.test"
          }
        }
      }),
      fetch: async (url, init) => {
        const requestUrl = String(url);
        const requestPath = new URL(requestUrl).pathname;
        opencodeRequests.push(requestUrl);
        if (requestPath === "/session") {
          throw new Error("default runner should reuse the bound primary session");
        }
        if (requestPath === "/session/ses_bound_primary" && init?.method === "PATCH") {
          const body = JSON.parse(String(init.body)) as { permission?: Array<{ permission: string; pattern: string; action: string }> };
          expect(body.permission).toContainEqual({ permission: "edit", pattern: "*", action: "allow" });
          return new Response(JSON.stringify({ id: "ses_bound_primary" }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        if (requestUrl.endsWith("/event?directory=" + encodeURIComponent(worktree))) {
          return opencodeEventStream([
            {
              type: "message.part.updated",
              properties: {
                part: {
                  sessionID: "ses_bound_primary",
                  type: "tool",
                  tool: "bash",
                  callID: "call_bound_test",
                  state: { status: "completed", title: "pnpm test", input: { command: "pnpm test" } }
                }
              }
            }
          ]);
        }
        if (requestUrl.includes("/prompt_async")) {
          expect(requestUrl).toContain("/session/ses_bound_primary/prompt_async");
          expect(String(init?.body)).toContain("Accepted plan goal");
          expect(String(init?.body)).not.toContain("Execution contract:");
          writeArticleImplementationAndTest(worktree, "bound session");
          return new Response(null, { status: 204 });
        }
        if (requestUrl.includes("/session/status")) {
          statusPolls += 1;
          return new Response(JSON.stringify(statusPolls === 1 ? { ses_bound_primary: { type: "busy" } } : {}), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        if (requestUrl.includes("/diff")) {
          expect(requestUrl).toContain("/session/ses_bound_primary/diff");
          return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
        }
        throw new Error(`unexpected OpenCode request: ${requestUrl}`);
      },
      verifyRun: () => ({ exitCode: 0, stdout: "ok", stderr: "" })
    });
    const taskId = await createAcceptedPlanTask(app);

    const response = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });
    await waitForTaskStage(app, taskId, "pr_ready");
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(response.statusCode).toBe(202);
    expect(opencodeRequests.map((request) => new URL(request).pathname)).not.toContain("/session");
    expect(snapshot.json().logs.lines.join("\n")).toContain("runtime.session_reused");
    await app.close();
  });

  it("falls back when bound OpenCode execution records an async assistant model error", async () => {
    const worktree = createGitWorktreeFixture();
    const promptBodies: Array<{ model?: { providerID?: string; modelID?: string } }> = [];
    let promptCount = 0;
    let statusPolls = 0;
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      githubEnv: {
        VELA_OPENCODE_SERVER_URL: "http://opencode.test",
        VELA_OPENCODE_MODEL: "litellm-cloud/doubao-seed-2.0-lite",
        VELA_OPENCODE_FALLBACK_MODEL: "volcano/doubao-seed-2.0-lite",
        VELA_OPENCODE_RUN_TIMEOUT_MS: "1000",
        VELA_OPENCODE_RUN_POLL_MS: "1"
      },
      bindRuntime: ({ task, now }) => ({
        ...runtimeBindingForTask(task.id, now),
        worktree: {
          id: `worktree-${task.id}`,
          path: worktree,
          branch: `vela/${task.id}`,
          baseSha: git(worktree, "rev-parse", "HEAD")
        },
        runtime: {
          ...runtimeBindingForTask(task.id, now).runtime,
          primarySessionRef: {
            provider: "opencode",
            rawId: "ses_bound_async_error",
            serverUrl: "http://opencode.test"
          }
        }
      }),
      fetch: async (url, init) => {
        const requestUrl = String(url);
        const requestPath = new URL(requestUrl).pathname;
        if (requestPath === "/session/ses_bound_async_error" && init?.method === "PATCH") {
          return new Response(JSON.stringify({ id: "ses_bound_async_error" }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        if (requestUrl.endsWith("/event?directory=" + encodeURIComponent(worktree))) {
          return opencodeEventStream([]);
        }
        if (requestUrl.includes("/prompt_async")) {
          promptCount += 1;
          const body = JSON.parse(String(init?.body ?? "{}")) as { model?: { providerID?: string; modelID?: string } };
          promptBodies.push(body);
          if (promptCount === 2) {
            writeArticleImplementationAndTest(worktree, "fallback execution");
          }
          return new Response(null, { status: 204 });
        }
        if (requestUrl.includes("/session/status")) {
          statusPolls += 1;
          return new Response(JSON.stringify(statusPolls === 1 || statusPolls === 3 ? { ses_bound_async_error: { type: "busy" } } : {}), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        if (requestUrl.includes("/session/ses_bound_async_error/message")) {
          return new Response(
            JSON.stringify(
              promptCount === 1
                ? [
                    {
                      info: {
                        role: "assistant",
                        providerID: "litellm-cloud",
                        modelID: "doubao-seed-2.0-lite",
                        error: { data: { message: "Authentication Error, Invalid proxy server token passed." } }
                      },
                      parts: []
                    }
                  ]
                : [{ info: { role: "assistant", providerID: "volcano", modelID: "doubao-seed-2.0-lite" }, parts: [{ type: "text", text: "已修改文件" }] }]
            ),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        if (requestUrl.includes("/diff")) {
          return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
        }
        throw new Error(`unexpected OpenCode request: ${requestUrl}`);
      },
      verifyRun: () => ({ exitCode: 0, stdout: "ok", stderr: "" })
    });
    const taskId = await createAcceptedPlanTask(app);

    const response = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });
    await waitForTaskStage(app, taskId, "pr_ready");
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(response.statusCode, response.body).toBe(202);
    expect(promptBodies.map((body) => body.model)).toEqual([
      { providerID: "litellm-cloud", modelID: "doubao-seed-2.0-lite" },
      { providerID: "volcano", modelID: "doubao-seed-2.0-lite" }
    ]);
    expect(snapshot.json().logs.lines.join("\n")).toContain("OpenCode execution fell back to volcano/doubao-seed-2.0-lite");
    await app.close();
  });

  it("lazily creates and persists a real OpenCode primary session before the configured default runner executes", async () => {
    const worktree = createGitWorktreeFixture();
    const opencodeRequests: string[] = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      githubEnv: {
        VELA_OPENCODE_SERVER_URL: "http://opencode.test",
        VELA_OPENCODE_RUN_TIMEOUT_MS: "1000",
        VELA_OPENCODE_RUN_POLL_MS: "1"
      },
      bindRuntime: ({ task, now }) => ({
        ...pendingRuntimeBindingForTask(task.id, now),
        worktree: {
          id: `worktree-${task.id}`,
          path: worktree,
          branch: `vela/${task.id}`,
          baseSha: git(worktree, "rev-parse", "HEAD")
        },
        runtime: {
          ...runtimeBindingForTask(task.id, now).runtime,
          primarySessionRef: {
            provider: "opencode",
            rawId: `placeholder-${task.id}`,
            serverUrl: "http://opencode.test"
          }
        }
      }),
      fetch: async (url, init) => {
        const requestUrl = String(url);
        const requestPath = new URL(requestUrl).pathname;
        const directoryHeader = init?.headers ? new Headers(init.headers).get("x-opencode-directory") : null;
        const matchesWorktree =
          new URL(requestUrl).searchParams.get("directory") === worktree || decodeURIComponent(directoryHeader ?? "") === worktree;
        opencodeRequests.push(requestUrl);
        if (requestPath === "/session" && matchesWorktree) {
          const sessionBody = JSON.parse(String(init?.body)) as { permission?: Array<{ permission: string; action: string }> };
          expect(sessionBody.permission).toContainEqual({ permission: "task", pattern: "*", action: "deny" });
          expect(sessionBody.permission).toContainEqual({ permission: "edit", pattern: "*", action: "allow" });
          return new Response(JSON.stringify({ id: "ses_real_default", title: "Vela execution" }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        if (requestUrl.endsWith("/event?directory=" + encodeURIComponent(worktree))) {
          return opencodeEventStream([
            {
              type: "message.part.updated",
              properties: {
                part: {
                  sessionID: "ses_real_default",
                  type: "tool",
                  tool: "bash",
                  callID: "call_default_test",
                  state: { status: "completed", title: "pnpm test", input: { command: "pnpm test" } }
                }
              }
            }
          ]);
        }
        if (requestUrl.includes("/prompt_async")) {
          expect(requestUrl).toContain("/session/ses_real_default/prompt_async");
          expect(String(init?.body)).toContain("Accepted plan goal");
          expect(String(init?.body)).toContain("Accepted plan files");
          expect(String(init?.body)).not.toContain("Execution contract:");
          expect(String(init?.body)).not.toContain("Context manifest:");
          expect(String(init?.body)).not.toContain("Delivery plan:");
          expect(String(init?.body)).toContain("请用中文与用户沟通");
          expect(String(init?.body)).not.toContain("noReply");
          writeArticleImplementationAndTest(worktree, "word count");
          return new Response(null, { status: 204 });
        }
        if (requestUrl.includes("/session/status")) {
          const statusPolls = opencodeRequests.filter((request) => request.includes("/session/status")).length;
          return new Response(JSON.stringify(statusPolls === 1 ? {} : statusPolls === 2 ? { ses_real_default: { type: "busy" } } : {}), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        if (requestUrl.includes("/diff")) {
          return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
        }
        throw new Error(`unexpected OpenCode request: ${requestUrl}`);
      },
      verifyRun: () => ({ exitCode: 0, stdout: "ok", stderr: "" })
    });
    const taskId = await createAcceptedPlanTask(app);

    const response = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });
    await waitForTaskStage(app, taskId, "pr_ready");
    const diff = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/diff` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(response.statusCode, response.body).toBe(202);
    expect(response.json().task.stage).toBe("executing");
    expect(diff.json().unifiedDiff).toContain("diff --git");
    expect(diff.json().files).toEqual([
      "frontend/src/routes/Article/Article.jsx",
      "frontend/src/routes/Article/Article.test.jsx"
    ]);
    expect(snapshot.json().verify.status).toBe("passed");
    expect(snapshot.json().logs.lines).toEqual(expect.arrayContaining([expect.stringContaining("message.part.updated bash pnpm test")]));
    expect(JSON.stringify(snapshot.json())).not.toContain("placeholder-");
    expect(opencodeRequests.some((request) => new URL(request).pathname === "/session")).toBe(true);
    expect(opencodeRequests.some((request) => request.includes("/event?"))).toBe(true);
    expect(opencodeRequests.filter((request) => request.includes("/session/status")).length).toBe(3);
    await app.close();
  });

  it("ignores Vela session artifact documents when checking and diffing execution changes", async () => {
    const worktree = createGitWorktreeFixture();
    let statusPolls = 0;
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      githubEnv: {
        VELA_OPENCODE_SERVER_URL: "http://opencode.test",
        VELA_OPENCODE_RUN_TIMEOUT_MS: "1000",
        VELA_OPENCODE_RUN_POLL_MS: "1"
      },
      bindRuntime: ({ task, now }) => ({
        ...runtimeBindingForTask(task.id, now),
        worktree: {
          id: `worktree-${task.id}`,
          path: worktree,
          branch: `vela/${task.id}`,
          baseSha: git(worktree, "rev-parse", "HEAD")
        },
        runtime: {
          ...runtimeBindingForTask(task.id, now).runtime,
          primarySessionRef: {
            provider: "opencode",
            rawId: "ses_with_artifacts",
            serverUrl: "http://opencode.test"
          }
        }
      }),
      fetch: async (url, init) => {
        const requestUrl = String(url);
        const requestPath = new URL(requestUrl).pathname;
        if (requestPath === "/session") {
          throw new Error("bound session should be reused");
        }
        if (requestPath === "/session/ses_with_artifacts" && init?.method === "PATCH") {
          return new Response(JSON.stringify({ id: "ses_with_artifacts" }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        if (requestUrl.endsWith("/event?directory=" + encodeURIComponent(worktree))) {
          return opencodeEventStream([]);
        }
        if (requestUrl.includes("/prompt_async")) {
          expect(String(init?.body)).toContain("Accepted plan goal");
          expect(String(init?.body)).not.toContain("Execution contract:");
          writeArticleImplementationAndTest(worktree, "artifact ignored");
          return new Response(null, { status: 204 });
        }
        if (requestUrl.includes("/session/status")) {
          statusPolls += 1;
          return new Response(JSON.stringify(statusPolls === 1 ? { ses_with_artifacts: { type: "busy" } } : {}), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        if (requestUrl.includes("/diff")) {
          return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
        }
        throw new Error(`unexpected OpenCode request: ${requestUrl}`);
      },
      verifyRun: () => ({ exitCode: 0, stdout: "ok", stderr: "" })
    });
    const taskId = await createAcceptedPlanTask(app);
    mkdirSync(join(worktree, ".vela/tasks", taskId), { recursive: true });
    writeFileSync(join(worktree, ".vela/tasks", taskId, "plan.md"), "# Plan\n\nEvidence from planning session.\n");

    const response = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });
    await waitForTaskStage(app, taskId, "pr_ready");
    const diff = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/diff` });

    expect(response.statusCode, response.body).toBe(202);
    expect(diff.json().files).toEqual([
      "frontend/src/routes/Article/Article.jsx",
      "frontend/src/routes/Article/Article.test.jsx"
    ]);
    expect(diff.json().unifiedDiff).not.toContain(".vela/tasks");
    await app.close();
  });

  it("fails the default OpenCode runner when the primary session does not become idle before timeout", async () => {
    const worktree = createGitWorktreeFixture();
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      githubEnv: {
        VELA_OPENCODE_SERVER_URL: "http://opencode.test",
        VELA_OPENCODE_RUN_TIMEOUT_MS: "0",
        VELA_OPENCODE_RUN_POLL_MS: "1"
      },
      bindRuntime: ({ task, now }) => ({
        ...pendingRuntimeBindingForTask(task.id, now),
        worktree: {
          id: `worktree-${task.id}`,
          path: worktree,
          branch: `vela/${task.id}`,
          baseSha: git(worktree, "rev-parse", "HEAD")
        }
      }),
      fetch: async (url) => {
        const requestUrl = String(url);
        if (new URL(requestUrl).pathname === "/session") {
          return new Response(JSON.stringify({ id: "ses_timeout", title: "Vela execution" }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        if (requestUrl.includes("/prompt_async")) {
          return new Response(null, { status: 204 });
        }
        if (requestUrl.includes("/event?")) {
          return opencodeEventStream([]);
        }
        if (requestUrl.includes("/session/status")) {
          return new Response(JSON.stringify({ ses_timeout: { type: "busy" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        throw new Error(`unexpected OpenCode request: ${requestUrl}`);
      }
    });
    const taskId = await createAcceptedPlanTask(app);

    await waitForTaskStage(app, taskId, "failed");
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(snapshot.json().logs.lines.join("\n")).toContain("did not become idle before timeout");
    await app.close();
  });

  it("stops OpenCode early when it enters Vela-owned verifier commands", async () => {
    const worktree = createGitWorktreeFixture();
    const opencodeRequests: string[] = [];
    let abortCalled = false;
    let promptAsyncCount = 0;
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      githubEnv: {
        VELA_OPENCODE_SERVER_URL: "http://opencode.test",
        VELA_OPENCODE_MODEL: "primary/model",
        VELA_OPENCODE_FALLBACK_MODEL: "fallback/model",
        VELA_OPENCODE_RUN_TIMEOUT_MS: "1000",
        VELA_OPENCODE_RUN_POLL_MS: "1"
      },
      bindRuntime: ({ task, now }) => ({
        ...pendingRuntimeBindingForTask(task.id, now),
        worktree: {
          id: `worktree-${task.id}`,
          path: worktree,
          branch: `vela/${task.id}`,
          baseSha: git(worktree, "rev-parse", "HEAD")
        }
      }),
      fetch: async (url) => {
        const requestUrl = String(url);
        const requestPath = new URL(requestUrl).pathname;
        opencodeRequests.push(requestUrl);
        if (requestPath === "/session") {
          return new Response(JSON.stringify({ id: "ses_verifier_loop", title: "Vela execution" }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        if (requestUrl.includes("/prompt_async")) {
          promptAsyncCount += 1;
          writeArticleImplementationAndTest(worktree, "verified by vela");
          return new Response(null, { status: 204 });
        }
        if (requestUrl.includes("/session/ses_verifier_loop/message")) {
          return new Response(
            JSON.stringify([
              {
                info: {
                  role: "assistant",
                  providerID: "primary",
                  modelID: "model",
                  error: { data: { message: "Aborted" } }
                },
                parts: []
              }
            ]),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        if (requestUrl.includes("/event?")) {
          return opencodeEventStream([
            {
              type: "session.next.tool.success",
              properties: {
                sessionID: "ses_verifier_loop",
                callID: "call_verify_test",
                name: "bash",
                input: { command: "npm run test" },
                structured: { exitCode: 1 },
                content: [{ type: "text", text: "Cannot find package 'jsdom'" }],
                provider: "local"
              }
            }
          ]);
        }
        if (requestUrl.includes("/session/status")) {
          return new Response(JSON.stringify({ ses_verifier_loop: { type: "busy" } }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        if (requestUrl.includes("/abort")) {
          abortCalled = true;
          return new Response(JSON.stringify(true), { status: 200, headers: { "content-type": "application/json" } });
        }
        if (requestUrl.includes("/diff")) {
          return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
        }
        throw new Error(`unexpected OpenCode request: ${requestUrl}`);
      },
      verifyRun: (command) =>
        command === "npm run test"
          ? { exitCode: 1, stdout: "", stderr: "Cannot find package 'jsdom'" }
          : { exitCode: 0, stdout: "build ok", stderr: "" }
    });
    const taskId = await createAcceptedPlanTask(app);

    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });
    await waitForTaskStage(app, taskId, "pr_ready");
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(abortCalled).toBe(true);
    expect(snapshot.json().verify).toMatchObject({
      status: "passed",
      commands: [
        { command: "npm run test", required: false, status: "not_configured" },
        { command: "npm run build -w frontend", required: true, status: "passed" }
      ]
    });
    expect(snapshot.json().logs.lines.join("\n")).toContain("runtime.workflow_policy_stop");
    expect(opencodeRequests.some((request) => request.includes("/session/ses_verifier_loop/abort"))).toBe(true);
    expect(promptAsyncCount).toBe(1);
    expect(snapshot.json().logs.lines.join("\n")).not.toContain("runtime.model_fallback");
    await app.close();
  });

  it("retries transient OpenCode create, prompt, and status failures before completing the task", async () => {
    const worktree = createGitWorktreeFixture();
    const attempts = { create: 0, prompt: 0, status: 0 };
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      githubEnv: {
        VELA_OPENCODE_SERVER_URL: "http://opencode.test",
        VELA_OPENCODE_RUN_TIMEOUT_MS: "1000",
        VELA_OPENCODE_RUN_POLL_MS: "1",
        VELA_OPENCODE_RETRY_ATTEMPTS: "2",
        VELA_OPENCODE_RETRY_BASE_MS: "0"
      },
      bindRuntime: ({ task, now }) => ({
        ...pendingRuntimeBindingForTask(task.id, now),
        worktree: {
          id: `worktree-${task.id}`,
          path: worktree,
          branch: `vela/${task.id}`,
          baseSha: git(worktree, "rev-parse", "HEAD")
        }
      }),
      fetch: async (url) => {
        const requestUrl = String(url);
        const requestPath = new URL(requestUrl).pathname;
        if (requestPath === "/session") {
          attempts.create += 1;
          if (attempts.create === 1) {
            return new Response(JSON.stringify({ error: "temporary create failure" }), {
              status: 503,
              headers: { "content-type": "application/json" }
            });
          }
          return new Response(JSON.stringify({ id: "ses_retry_success", title: "Vela execution" }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        if (requestUrl.includes("/event?")) {
          return opencodeEventStream([]);
        }
        if (requestUrl.includes("/prompt_async")) {
          attempts.prompt += 1;
          if (attempts.prompt === 1) {
            return new Response(JSON.stringify({ error: "temporary prompt failure" }), {
              status: 502,
              headers: { "content-type": "application/json" }
            });
          }
          writeArticleImplementationAndTest(worktree, "retry ok");
          return new Response(null, { status: 204 });
        }
        if (requestUrl.includes("/session/status")) {
          attempts.status += 1;
          if (attempts.status === 1) {
            return new Response(JSON.stringify({ error: "temporary status failure" }), {
              status: 503,
              headers: { "content-type": "application/json" }
            });
          }
          return new Response(
            JSON.stringify(attempts.status === 2 ? { ses_retry_success: { type: "busy" } } : {}),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        if (requestUrl.includes("/diff")) {
          return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
        }
        throw new Error(`unexpected OpenCode request: ${requestUrl}`);
      },
      verifyRun: () => ({ exitCode: 0, stdout: "ok", stderr: "" })
    });
    const taskId = await createAcceptedPlanTask(app);

    const response = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });
    await waitForTaskStage(app, taskId, "pr_ready");
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });
    const logs = snapshot.json().logs.lines.join("\n");

    expect(response.statusCode).toBe(202);
    expect(snapshot.json().task.stage).toBe("pr_ready");
    expect(attempts).toEqual({ create: 2, prompt: 2, status: 3 });
    expect(logs).toContain("OpenCode create_session attempt 1 failed");
    expect(logs).toContain("OpenCode prompt_async attempt 1 failed");
    expect(logs).toContain("OpenCode session_status attempt 1 failed");
    expect(events.json().events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "runtime_event",
          payload: expect.objectContaining({ subtype: "runtime.retry", operation: "create_session", attempt: 1 })
        }),
        expect.objectContaining({
          type: "runtime_event",
          payload: expect.objectContaining({ subtype: "runtime.retry", operation: "prompt_async", attempt: 1 })
        }),
        expect.objectContaining({
          type: "runtime_event",
          payload: expect.objectContaining({ subtype: "runtime.retry", operation: "session_status", attempt: 1 })
        })
      ])
    );
    await app.close();
  });

  it("fails default OpenCode execution when the assistant produces no worktree diff", async () => {
    const worktree = createGitWorktreeFixture();
    let statusPolls = 0;
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      githubEnv: {
        VELA_OPENCODE_SERVER_URL: "http://opencode.test",
        VELA_OPENCODE_RUN_TIMEOUT_MS: "1000",
        VELA_OPENCODE_RUN_POLL_MS: "1"
      },
      bindRuntime: ({ task, now }) => ({
        ...pendingRuntimeBindingForTask(task.id, now),
        worktree: {
          id: `worktree-${task.id}`,
          path: worktree,
          branch: `vela/${task.id}`,
          baseSha: git(worktree, "rev-parse", "HEAD")
        }
      }),
      fetch: async (url) => {
        const requestUrl = String(url);
        const requestPath = new URL(requestUrl).pathname;
        if (requestPath === "/session") {
          return new Response(JSON.stringify({ id: "ses_no_diff", title: "Vela execution" }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        if (requestUrl.includes("/event?")) {
          return opencodeEventStream([]);
        }
        if (requestUrl.includes("/prompt_async")) {
          return new Response(null, { status: 204 });
        }
        if (requestUrl.includes("/session/status")) {
          statusPolls += 1;
          return new Response(JSON.stringify(statusPolls === 1 ? { ses_no_diff: { type: "busy" } } : {}), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        if (requestUrl.includes("/diff")) {
          return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
        }
        throw new Error(`unexpected OpenCode request: ${requestUrl}`);
      },
      verifyRun: () => ({ exitCode: 0, stdout: "ok", stderr: "" })
    });
    const taskId = await createAcceptedPlanTask(app);

    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });
    await waitForTaskStage(app, taskId, "failed");
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });

    expect(snapshot.json().task.stage).toBe("failed");
    expect(snapshot.json().logs.lines.join("\n")).toContain("execution_no_diff");
    expect(snapshot.json().artifacts.map((artifact: { kind: string }) => artifact.kind)).not.toContain("change_artifact");
    expect(events.json().events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "error",
          stage: "failed",
          payload: expect.objectContaining({ code: "execution_failed", message: expect.stringContaining("execution_no_diff") })
        })
      ])
    );
    await app.close();
  });

  it("fails default OpenCode execution when production changes do not include behavior tests", async () => {
    const worktree = createGitWorktreeFixture();
    let statusPolls = 0;
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      githubEnv: {
        VELA_OPENCODE_SERVER_URL: "http://opencode.test",
        VELA_OPENCODE_RUN_TIMEOUT_MS: "1000",
        VELA_OPENCODE_RUN_POLL_MS: "1"
      },
      bindRuntime: ({ task, now }) => ({
        ...pendingRuntimeBindingForTask(task.id, now),
        worktree: {
          id: `worktree-${task.id}`,
          path: worktree,
          branch: `vela/${task.id}`,
          baseSha: git(worktree, "rev-parse", "HEAD")
        }
      }),
      fetch: async (url) => {
        const requestUrl = String(url);
        const requestPath = new URL(requestUrl).pathname;
        if (requestPath === "/session") {
          return new Response(JSON.stringify({ id: "ses_no_behavior_tests", title: "Vela execution" }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        if (requestUrl.includes("/event?")) {
          return opencodeEventStream([]);
        }
        if (requestUrl.includes("/prompt_async")) {
          writeFileSync(join(worktree, "frontend/src/routes/Article/Article.jsx"), "export default function Article(){return 'no test coverage'};\n");
          return new Response(null, { status: 204 });
        }
        if (requestUrl.includes("/session/status")) {
          statusPolls += 1;
          return new Response(JSON.stringify(statusPolls === 1 ? { ses_no_behavior_tests: { type: "busy" } } : {}), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        if (requestUrl.includes("/diff")) {
          return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
        }
        throw new Error(`unexpected OpenCode request: ${requestUrl}`);
      },
      verifyRun: () => ({ exitCode: 0, stdout: "ok", stderr: "" })
    });
    const taskId = await createAcceptedPlanTask(app);

    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });
    await waitForTaskStage(app, taskId, "failed");
    const artifacts = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/artifacts` });
    const change = artifacts.json().artifacts.find((artifact: { kind: string }) => artifact.kind === "change_artifact")?.payload;

    expect(change).toMatchObject({
      auditStatus: "needs_human",
      riskFlags: expect.arrayContaining(["behavior_tests_missing"]),
      filesChanged: [{ path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" }]
    });
    await app.close();
  });

  it("blocks steering while the default OpenCode prompt_async dispatch is in flight", async () => {
    const worktree = createGitWorktreeFixture();
    let releasePrompt: (() => void) | undefined;
    let promptEntered = false;
    let statusPolls = 0;
    const promptReleased = new Promise<void>((resolve) => {
      releasePrompt = resolve;
    });
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      githubEnv: {
        VELA_OPENCODE_SERVER_URL: "http://opencode.test",
        VELA_OPENCODE_RUN_TIMEOUT_MS: "1000",
        VELA_OPENCODE_RUN_POLL_MS: "1"
      },
      bindRuntime: ({ task, now }) => ({
        ...pendingRuntimeBindingForTask(task.id, now),
        worktree: {
          id: `worktree-${task.id}`,
          path: worktree,
          branch: `vela/${task.id}`,
          baseSha: git(worktree, "rev-parse", "HEAD")
        }
      }),
      fetch: async (url) => {
        const requestUrl = String(url);
        const requestPath = new URL(requestUrl).pathname;
        if (requestPath === "/session") {
          return new Response(JSON.stringify({ id: "ses_gate", title: "Vela execution" }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        if (requestUrl.includes("/event?")) {
          return opencodeEventStream([]);
        }
        if (requestUrl.includes("/prompt_async")) {
          promptEntered = true;
          await promptReleased;
          writeArticleImplementationAndTest(worktree, "gated");
          return new Response(null, { status: 204 });
        }
        if (requestUrl.includes("/session/status")) {
          statusPolls += 1;
          return new Response(JSON.stringify(statusPolls === 1 ? { ses_gate: { type: "busy" } } : {}), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        }
        if (requestUrl.includes("/diff")) {
          return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
        }
        throw new Error(`unexpected OpenCode request: ${requestUrl}`);
      },
      verifyRun: () => ({ exitCode: 0, stdout: "ok", stderr: "" })
    });
    const taskId = await createAcceptedPlanTask(app);

    const run = app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });
    await waitForCondition(() => promptEntered, "prompt_async dispatch was not entered");
    const steer = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/steer`, payload: { message: "先别改导航" } });
    releasePrompt?.();
    await run;
    await waitForTaskStage(app, taskId, "pr_ready");

    expect(steer.statusCode).toBe(409);
    expect(steer.json()).toEqual({ error: "prompt dispatch already in progress" });
    await app.close();
  });

  it("reconciles an active OpenCode execution after an API restart instead of leaving it running forever", async () => {
    const databasePath = join(mkdtempSync(join(tmpdir(), "vela-api-restart-")), "vela.db");
    const appBeforeRestart = buildApiApp({
      databasePath,
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now),
      runTask: async () =>
        new Promise(() => {
          // Simulate an OpenCode execution that was in-flight when the API process exited.
        })
    });
    const taskId = await createAcceptedPlanTask(appBeforeRestart);
    const run = await appBeforeRestart.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });

    expect(run.statusCode).toBe(202);
    await appBeforeRestart.close();

    const appAfterRestart = buildApiApp({
      databasePath,
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now)
    });
    const snapshot = await appAfterRestart.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(snapshot.json().task.stage).toBe("failed");
    expect(snapshot.json().runtime.status).toBe("failed");
    expect(snapshot.json().logs.lines.join("\n")).toContain("execution_reconciled_after_restart");
    await appAfterRestart.close();
  });

  it("fails with a clear task event when OpenCode create-session retries are exhausted", async () => {
    const worktree = createGitWorktreeFixture();
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      githubEnv: {
        VELA_OPENCODE_SERVER_URL: "http://opencode.test",
        VELA_OPENCODE_RETRY_ATTEMPTS: "2",
        VELA_OPENCODE_RETRY_BASE_MS: "0"
      },
      bindRuntime: ({ task, now }) => ({
        ...pendingRuntimeBindingForTask(task.id, now),
        worktree: {
          id: `worktree-${task.id}`,
          path: worktree,
          branch: `vela/${task.id}`,
          baseSha: git(worktree, "rev-parse", "HEAD")
        }
      }),
      fetch: async (url) => {
        const requestUrl = String(url);
        if (new URL(requestUrl).pathname === "/session") {
          return new Response(JSON.stringify({ error: "temporary unavailable" }), {
            status: 503,
            headers: { "content-type": "application/json" }
          });
        }
        throw new Error(`unexpected OpenCode request: ${requestUrl}`);
      }
    });
    const taskId = await createAcceptedPlanTask(app);

    await waitForTaskStage(app, taskId, "failed");
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(snapshot.json().logs.lines.join("\n")).toContain("OpenCode create_session failed after 2 attempts");
    expect(snapshot.json().logs.lines.join("\n")).toContain("execution_failed");
    await app.close();
  });

  it("moves a failed task back to executable state when retry is requested", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-api-runtime-attempt-"));
    const databasePath = join(root, "vela.db");
    let runCalls = 0;
    const app = buildApiApp({
      databasePath,
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now),
      runTask: async ({ binding }) => {
        runCalls += 1;
        if (runCalls === 1) {
          throw new Error("first execution failed");
        }
        return {
          changeArtifact: {
            schemaVersion: "vela.change.v1",
            baseSha: binding.worktree.baseSha,
            headSha: "retry-head",
            filesChanged: [
              { path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" },
              { path: "frontend/src/routes/Article/Article.test.jsx", changeType: "add" }
            ],
            diffSummary: "retry changed Article.jsx",
            patch: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n+retry patch",
            forbiddenFilesTouched: [],
            riskFlags: [],
            auditStatus: "passed"
          },
          verifyReport: {
            schemaVersion: "vela.verify.v1",
            commands: [{ command: "pnpm test", cwd: binding.worktree.path, required: true, exitCode: 0, durationMs: 1, status: "passed" }],
            status: "passed"
          }
        };
      }
    });
    const taskId = await createAcceptedPlanTask(app);

    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });
    await waitForTaskStage(app, taskId, "failed");
    const retry = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/retry` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });

    expect(retry.statusCode).toBe(200);
    expect(retry.json().task.stage).toBe("executing");
    expect(snapshot.json().runtime.status).toBe("ready");
    expect(snapshot.json().controls).toMatchObject({ canRun: true, canRetry: false });
    expect(snapshot.json().runtime.attempts).toEqual([expect.objectContaining({ status: "failed" })]);
    expect(events.json().events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "stage_transitioned",
          stage: "executing",
          payload: expect.objectContaining({ reason: "retry_requested" })
        })
      ])
    );

    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });
    await waitForTaskStage(app, taskId, "pr_ready");
    const completedSnapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    await app.close();

    const store = createSqliteStorage({ databasePath });
    store.migrate();
    const attempts = store.listExecutionRuns(taskId);
    store.close();

    expect(runCalls).toBe(2);
    expect(attempts.map((attempt) => attempt.status)).toEqual(["failed", "completed"]);
    expect(attempts[0]?.id).not.toBe(attempts[1]?.id);
    expect(completedSnapshot.json().runtime.currentAttemptId).toBe(attempts[1]?.id);
    expect(completedSnapshot.json().runtime.attempts).toEqual([
      expect.objectContaining({ id: attempts[0]?.id, status: "failed" }),
      expect.objectContaining({ id: attempts[1]?.id, status: "completed" })
    ]);
  });

  it("records partial worktree diff when execution fails after edits", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now),
      runTask: async ({ binding }) => {
        writeFileSync(join(binding.worktree.path, "frontend/src/routes/Article/Article.jsx"), "export default function Article(){return 'partial diff'};\n");
        mkdirSync(join(binding.worktree.path, "frontend/src/services"), { recursive: true });
        writeFileSync(join(binding.worktree.path, "frontend/src/services/newService.js"), "export function newService(){return true;}\n");
        writeFileSync(join(binding.worktree.path, "frontend/src/services/empty.js"), "");
        writeFileSync(join(binding.worktree.path, "frontend/src/services/logo.bin"), Buffer.from([0, 1, 2, 3]));
        throw new Error("session timed out while verifier was still running");
      }
    });
    const taskId = await createAcceptedPlanTask(app);

    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });
    await waitForTaskStage(app, taskId, "failed");
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(snapshot.json().task.stage).toBe("failed");
    expect(snapshot.json().diff).toMatchObject({
      files: ["frontend/src/routes/Article/Article.jsx", "frontend/src/services/empty.js", "frontend/src/services/logo.bin", "frontend/src/services/newService.js"],
      source: "change_artifact"
    });
    expect(snapshot.json().diff.unifiedDiff).toContain("new file mode 100644");
    expect(snapshot.json().diff.unifiedDiff).toContain("Binary files /dev/null and b/frontend/src/services/logo.bin differ");
    expect(snapshot.json().artifacts.map((artifact: { kind: string }) => artifact.kind)).toContain("change_artifact");
    expect(snapshot.json().events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "artifact_recorded",
          stage: "failed",
          payload: expect.objectContaining({ kind: "change_artifact", reason: "execution_failed_partial_diff" })
        })
      ])
    );
    await app.close();
  });

  it("composes a web-safe task snapshot with diff, logs, verify status, PR controls, and no raw runtime refs", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now),
      runTask: async ({ binding }) => ({
        logs: ["running execution contract"],
        changeArtifact: {
          schemaVersion: "vela.change.v1",
          baseSha: binding.worktree.baseSha,
          headSha: "head",
          filesChanged: [
            { path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" },
            { path: "frontend/src/routes/Article/Article.test.jsx", changeType: "add" }
          ],
          diffSummary: "modified Article.jsx",
          patch: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n+snapshot patch",
          forbiddenFilesTouched: [],
          riskFlags: [],
          auditStatus: "passed"
        },
        verifyReport: {
          schemaVersion: "vela.verify.v1",
          commands: [{ command: "pnpm test", cwd: binding.worktree.path, required: true, exitCode: 0, durationMs: 1, status: "passed" }],
          status: "passed"
        }
      }),
      runtimeAdapter: {
        steer: async () => undefined,
        abort: async () => true,
        respondPermission: async () => undefined
      }
    });
    const taskId = await createAcceptedPlanTask(app);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });

    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const diff = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/diff` });
    const stream = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/stream` });
    const logs = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/logs` });
    const body = snapshot.json();

    expect(snapshot.statusCode).toBe(200);
    expect(body.task.stage).toBe("pr_ready");
    expect(body.artifacts.every((artifact: { payload?: unknown }) => artifact.payload === undefined)).toBe(true);
    expect(body.diff).toEqual({
      files: ["frontend/src/routes/Article/Article.jsx", "frontend/src/routes/Article/Article.test.jsx"],
      unifiedDiff: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n+snapshot patch",
      source: "change_artifact"
    });
    expect(diff.json()).toEqual(body.diff);
    expect(body.verify).toEqual({ status: "passed", commands: [{ command: "pnpm test", required: true, status: "passed" }] });
    expect(body.pr).toEqual({ status: "ready", url: null });
    expect(body.controls.canCreatePr).toBe(true);
    expect(body.logs.lines.join("\n")).toContain("pr_ready stage_transitioned");
    expect(stream.body).toContain("event: verification_completed");
    expect(JSON.stringify(logs.json())).not.toContain("/tmp/vela/");
    expect(JSON.stringify(body)).not.toContain("ses_primary_secret");
    expect(JSON.stringify(body)).not.toContain("/tmp/vela/");
    await app.close();
  });

  it("hides the OpenCode app shell target unless the dev spike flag is enabled", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: false,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now)
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    const response = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/opencode-shell` });

    expect(response.statusCode).toBe(404);
    expect(JSON.stringify(response.json())).not.toContain("ses_primary_secret");
    await app.close();
  });

  it("returns a dev-only OpenCode app shell route for a runtime-bound task", async () => {
    let worktreePath = "";
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: false,
      exposeOpenCodeShell: true,
      opencodeAppUrl: "http://127.0.0.1:5174/",
      bindRuntime: ({ task, now }) => {
        const binding = runtimeBindingForTask(task.id, now);
        worktreePath = binding.worktree.path;
        return binding;
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "executing");
    const routePath = `/${base64UrlEncode(worktreePath)}/session/ses_primary_secret`;

    const response = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/opencode-shell` });

    expect(response.statusCode).toBe(200);
    const routeHref = withServerLaunchQuery(`http://127.0.0.1:5174${routePath}`, "http://127.0.0.1:4096", taskId, "http://localhost:80");
    expect(response.json()).toEqual({
      target: {
        mode: "opencode_app",
        taskId,
        appUrl: "http://127.0.0.1:5174",
        serverUrl: "http://127.0.0.1:4096",
        routePath,
        href: routeHref,
        sessionBound: true,
        runtimeStatus: "executing",
        ownership: "managed"
      }
    });
    await app.close();
  });

  it("returns a product shell target without raw OpenCode refs", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: false,
      opencodeAppUrl: "http://127.0.0.1:5174/",
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now)
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "executing");

    const response = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/shell-target` });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      schemaVersion: "vela.task_shell_target.v1",
      taskId,
      mode: "opencode_app",
      href: `/api/tasks/${taskId}/shell-open`,
      runtimeStatus: "executing",
      sessionBound: true
    });
    expect(JSON.stringify(response.json())).not.toContain("ses_primary_secret");
    expect(JSON.stringify(response.json())).not.toContain("127.0.0.1:4096");
    expect(JSON.stringify(response.json())).not.toContain("/tmp/vela-api-default-runner-");
    await app.close();
  });

  it("starts same-session OpenCode planning for runtime-created tasks before local Vela planning", async () => {
    let planningCall:
      | {
          bindingSession: string;
          requirement: string;
          taskStage: string;
        }
      | undefined;
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      opencodeAppUrl: "http://127.0.0.1:5174/",
      bindRuntime: ({ task, now }) => pendingRuntimeBindingForTask(task.id, now),
      runtimeAdapter: {
        async startPlanning(binding, { task, requirement }) {
          planningCall = {
            bindingSession: binding.runtime.primarySessionRef.rawId,
            requirement,
            taskStage: task.stage
          };
          return {
            primarySessionRef: {
              ...binding.runtime.primarySessionRef,
              rawId: "ses_planning"
            }
          };
        },
        async steer() {},
        async abort() {
          return true;
        },
        async respondPermission() {}
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "全量审查这个作业" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "clarifying");

    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const shellTarget = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/shell-target` });
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });

    expect(planningCall).toEqual({
      bindingSession: `pending-${taskId}`,
      requirement: "全量审查这个作业",
      taskStage: "clarifying"
    });
    expect(snapshot.json().plan).toBeNull();
    expect(snapshot.json().artifacts).toEqual([]);
    expect(shellTarget.json()).toMatchObject({
      mode: "opencode_app",
      runtimeStatus: "ready",
      sessionBound: true
    });
    expect(JSON.stringify(shellTarget.json())).not.toContain("ses_planning");
    expect(events.json().events.some((event: { payload?: { reason?: string } }) => event.payload?.reason === "opencode_planning_started")).toBe(
      true
    );
    expect(
      events
        .json()
        .events.some((event: { payload?: { subtype?: string } }) => event.payload?.subtype === "runtime.planning_prompt_sent")
    ).toBe(true);
    await app.close();
  });

  it("records same-session planning dispatch before OpenCode planning resolves", async () => {
    let resolvePlanning: (() => void) | undefined;
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      githubEnv: { VELA_OPENCODE_PLANNING_START_TIMEOUT_MS: "0" },
      bindRuntime: ({ task, now }) => pendingRuntimeBindingForTask(task.id, now),
      runtimeAdapter: {
        startPlanning(binding) {
          return new Promise((resolve) => {
            resolvePlanning = resolve;
          }).then(() => ({
            primarySessionRef: {
              ...binding.runtime.primarySessionRef,
              rawId: "ses_planning"
            }
          }));
        },
        async steer() {},
        async abort() {
          return true;
        },
        async respondPermission() {}
      }
    });

    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "全量审查这个作业" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "clarifying");
    await waitForTaskEvent(app, taskId, (event) => event.payload?.subtype === "runtime.planning_prompt_dispatching");

    let events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });
    expect(events.json().events.some((event: { payload?: { subtype?: string } }) => event.payload?.subtype === "runtime.planning_prompt_sent")).toBe(
      false
    );

    resolvePlanning?.();
    await waitForTaskEvent(app, taskId, (event) => event.payload?.subtype === "runtime.planning_prompt_sent");
    events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });
    expect(events.json().events.some((event: { payload?: { subtype?: string } }) => event.payload?.subtype === "runtime.session_bound")).toBe(
      true
    );
    await app.close();
  });

  it("fails same-session planning with a specific error when OpenCode planning start hangs", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      githubEnv: { VELA_OPENCODE_PLANNING_START_TIMEOUT_MS: "5" },
      bindRuntime: ({ task, now }) => pendingRuntimeBindingForTask(task.id, now),
      runtimeAdapter: {
        async startPlanning() {
          return new Promise(() => {});
        },
        async steer() {},
        async abort() {
          return true;
        },
        async respondPermission() {}
      }
    });

    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "全量审查这个作业" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "failed");
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });
    expect(
      events
        .json()
        .events.some((event: { payload?: { subtype?: string } }) => event.payload?.subtype === "runtime.planning_prompt_dispatching")
    ).toBe(true);
    expect(events.json().events.some((event: { payload?: { code?: string } }) => event.payload?.code === "opencode_planning_start_timeout")).toBe(
      true
    );
    expect(events.json().events.some((event: { payload?: { subtype?: string } }) => event.payload?.subtype === "runtime.planning_prompt_sent")).toBe(
      false
    );
    await app.close();
  });

  it("imports same-session OpenCode planning artifacts from the task artifact workspace before plan acceptance", async () => {
    let worktreePath = "";
    let executionStarted = false;
    let abortCount = 0;
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => {
        const binding = pendingRuntimeBindingForTask(task.id, now);
        worktreePath = binding.worktree.path;
        return binding;
      },
      runtimeAdapter: {
        async startPlanning(binding) {
          return {
            primarySessionRef: {
              ...binding.runtime.primarySessionRef,
              rawId: "ses_workspace_plan"
            }
          };
        },
        async steer() {},
        async abort() {
          abortCount += 1;
          return true;
        },
        async respondPermission() {}
      },
      runTask: async ({ binding, executionContract }) => {
        executionStarted = true;
        expect(executionContract.artifacts.plan?.id).toBeTruthy();
        return {
          logs: ["executed from workspace plan"],
          changeArtifact: {
            schemaVersion: "vela.change.v1",
            baseSha: binding.worktree.baseSha,
            headSha: "head",
            filesChanged: [{ path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" }],
            diffSummary: "modified Article.jsx",
            patch: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n+workspace plan execution",
            forbiddenFilesTouched: [],
            riskFlags: [],
            auditStatus: "passed"
          },
          verifyReport: {
            schemaVersion: "vela.verify.v1",
            commands: [{ command: "npm run build -w frontend", cwd: binding.worktree.path, required: true, exitCode: 0, durationMs: 1, status: "passed" }],
            status: "passed"
          }
        };
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "clarifying");
    const artifactDir = join(worktreePath, ".vela/tasks", taskId);
    mkdirSync(artifactDir, { recursive: true });
    writeFileSync(
      join(artifactDir, "plan.md"),
      [
        "# 交付计划",
        "",
        "## 预计修改文件",
        "- `frontend/src/routes/Article/Article.jsx`",
        "",
        "## 实施步骤",
        "- 在 Article 页面根据 body 计算字数。",
        "- 在正文附近展示预计阅读时间。",
        "- 新增或更新行为测试覆盖字数和预计阅读时间展示。",
        "",
        "## 验证方式",
        "- `npm run test`",
        "- `npm run build -w frontend`",
        "",
        "<!-- vela:plan-ready -->"
      ].join("\n")
    );

    const synced = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const gates = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/artifact-gates` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const accepted = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/plan/accept` });

    expect(synced.statusCode).toBe(200);
    expect(synced.json()).toMatchObject({ schemaVersion: "vela.artifact_gates_sync.v1", taskId, synced: true });
    expect(gates.statusCode).toBe(200);
    expect(gates.json().gates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "context_manifest", ready: true, source: "artifact_workspace" }),
        expect.objectContaining({ kind: "delivery_plan", ready: true, source: "artifact_workspace" })
      ])
    );
    expect(snapshot.json().task.stage).toBe("waiting_user");
    expect(snapshot.json().plan.files).toContain("frontend/src/routes/Article/Article.jsx");
    expect(snapshot.json().plan.steps).toContain("在 Article 页面根据 body 计算字数。");
    expect(accepted.statusCode, accepted.body).toBe(202);
    expect(executionStarted).toBe(true);
    expect(abortCount).toBe(1);
    await app.close();
  });

  it("syncs a ready same-session workspace plan without waiting on DSL model generation", async () => {
    let worktreePath = "";
    let dslModelCalls = 0;
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      dslModel: {
        async complete() {
          dslModelCalls += 1;
          return new Promise(() => {});
        }
      },
      bindRuntime: ({ task, now }) => {
        const binding = pendingRuntimeBindingForTask(task.id, now);
        worktreePath = binding.worktree.path;
        return binding;
      },
      runtimeAdapter: {
        async startPlanning(binding) {
          return {
            primarySessionRef: {
              ...binding.runtime.primarySessionRef,
              rawId: "ses_workspace_plan"
            }
          };
        },
        async steer() {},
        async abort() {
          return true;
        },
        async respondPermission() {}
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "在文章正文下方显示“本文共 XXX 字，预计阅读 X 分钟”，前端基于 `Article.body` 计算" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "clarifying");
    const artifactDir = join(worktreePath, ".vela/tasks", taskId);
    mkdirSync(artifactDir, { recursive: true });
    writeFileSync(
      join(artifactDir, "plan.md"),
      [
        "# 任务计划：文章正文显示字数和预计阅读时长",
        "",
        "## 已调查上下文",
        "- 文章详情页位于 `frontend/src/routes/Article/Article.jsx`。",
        "",
        "## 实施计划",
        "- 新建 `frontend/src/helpers/wordCounter.js` 统计正文字符数。",
        "- 新建 `frontend/src/helpers/readingTime.js` 计算阅读分钟数。",
        "- 新建 `frontend/src/helpers/wordCounter.test.js` 和 `frontend/src/helpers/readingTime.test.js` 覆盖行为。",
        "- 修改 `frontend/src/routes/Article/Article.jsx` 在正文下方展示文案。",
        "",
        "## 验证方式",
        "- `npm run test`",
        "- `npm run build -w frontend`",
        "",
        "<!-- vela:plan-ready -->"
      ].join("\n")
    );

    const synced = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(dslModelCalls).toBe(0);
    expect(synced.statusCode).toBe(200);
    expect(synced.json()).toMatchObject({ synced: true });
    expect(snapshot.json().task.stage).toBe("waiting_user");
    expect(snapshot.json().plan.files).toEqual(
      expect.arrayContaining([
        "frontend/src/routes/Article/Article.jsx",
        "frontend/src/helpers/wordCounter.test.js",
        "frontend/src/helpers/readingTime.test.js"
      ])
    );
    await app.close();
  });

  it("includes files created under a mentioned directory in the accepted workspace plan", async () => {
    let worktreePath = "";
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => {
        const binding = pendingRuntimeBindingForTask(task.id, now);
        worktreePath = binding.worktree.path;
        return binding;
      },
      runtimeAdapter: {
        async startPlanning(binding) {
          return {
            primarySessionRef: {
              ...binding.runtime.primarySessionRef,
              rawId: "ses_workspace_plan"
            }
          };
        },
        async steer() {},
        async abort() {
          return true;
        },
        async respondPermission() {}
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "在文章正文下方显示字数和预计阅读时间" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "clarifying");
    const artifactDir = join(worktreePath, ".vela/tasks", taskId);
    mkdirSync(artifactDir, { recursive: true });
    writeFileSync(
      join(artifactDir, "plan.md"),
      [
        "# 任务计划",
        "",
        "## 实施步骤",
        "- 在 `frontend/src/helpers/` 新建 `readingStats.js`。",
        "- 在同目录新建 `readingStats.test.js` 编写单元测试。",
        "- 修改 `frontend/src/routes/Article/Article.jsx` 展示统计信息。",
        "",
        "## 验证方式",
        "- `npm run test`",
        "- `npm run build -w frontend`",
        "",
        "<!-- vela:plan-ready -->"
      ].join("\n")
    );

    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(snapshot.json().task.stage).toBe("waiting_user");
    expect(snapshot.json().plan.files).toEqual(
      expect.arrayContaining([
        "frontend/src/helpers/readingStats.js",
        "frontend/src/helpers/readingStats.test.js",
        "frontend/src/routes/Article/Article.jsx"
      ])
    );
    await app.close();
  });

  it("requests same-session plan revision when a workspace plan fails the quality gate", async () => {
    let worktreePath = "";
    const steeredMessages: string[] = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => {
        const binding = pendingRuntimeBindingForTask(task.id, now);
        worktreePath = binding.worktree.path;
        return binding;
      },
      runtimeAdapter: {
        async startPlanning(binding) {
          return {
            primarySessionRef: {
              ...binding.runtime.primarySessionRef,
              rawId: "ses_workspace_plan"
            }
          };
        },
        async steer(_binding, message) {
          steeredMessages.push(message);
        },
        async abort() {
          return true;
        },
        async respondPermission() {}
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "在文章正文下方显示字数和预计阅读时间" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "clarifying");
    const artifactDir = join(worktreePath, ".vela/tasks", taskId);
    mkdirSync(artifactDir, { recursive: true });
    writeFileSync(
      join(artifactDir, "plan.md"),
      [
        "# 任务计划",
        "",
        "## 实施步骤",
        "- 修改 `frontend/src/routes/Article/Article.jsx` 展示统计信息。",
        "",
        "## 验证方式",
        "- `npm run test`",
        "",
        "<!-- vela:plan-ready -->"
      ].join("\n")
    );

    const sync = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const revision = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/plan/revise` });
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });

    expect(sync.json()).toMatchObject({ synced: false });
    expect(revision.statusCode, revision.body).toBe(202);
    expect(revision.json()).toMatchObject({ accepted: true, forwardedToPlanning: true });
    expect(steeredMessages).toHaveLength(1);
    expect(steeredMessages[0]).toContain("请修订");
    expect(steeredMessages[0]).toContain(".vela/tasks");
    expect(steeredMessages[0]).toContain("missing_behavior_test_evidence");
    expect(steeredMessages[0]).toContain("如果需要用户确认");
    expect(JSON.stringify(events.json())).toContain("plan_revision_requested");
    await app.close();
  });

  it("does not record a successful plan revision request when planning steering fails", async () => {
    let worktreePath = "";
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => {
        const binding = pendingRuntimeBindingForTask(task.id, now);
        worktreePath = binding.worktree.path;
        return binding;
      },
      runtimeAdapter: {
        async startPlanning(binding) {
          return {
            primarySessionRef: {
              ...binding.runtime.primarySessionRef,
              rawId: "ses_workspace_plan"
            }
          };
        },
        async steer() {
          throw new Error("V2 session prompt is not available yet");
        },
        async abort() {
          return true;
        },
        async respondPermission() {}
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "在文章正文下方显示字数和预计阅读时间" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "clarifying");
    const artifactDir = join(worktreePath, ".vela/tasks", taskId);
    mkdirSync(artifactDir, { recursive: true });
    writeFileSync(
      join(artifactDir, "plan.md"),
      [
        "# 任务计划",
        "",
        "## 实施步骤",
        "- 修改 `frontend/src/routes/Article/Article.jsx` 展示统计信息。",
        "",
        "## 验证方式",
        "- `npm run test`",
        "",
        "<!-- vela:plan-ready -->"
      ].join("\n")
    );

    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const revision = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/plan/revise` });
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });

    expect(revision.statusCode, revision.body).toBe(502);
    expect(revision.json()).toMatchObject({ error: "planning revision dispatch failed" });
    expect(JSON.stringify(events.json())).not.toContain("plan_revision_requested");
    expect(JSON.stringify(events.json())).toContain("plan_revision_failed");
    await app.close();
  });

  it("imports a ready workspace plan with verification scenarios and draft placeholders", async () => {
    let worktreePath = "";
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => {
        const binding = pendingRuntimeBindingForTask(task.id, now);
        worktreePath = binding.worktree.path;
        return binding;
      },
      runtimeAdapter: {
        async startPlanning(binding) {
          return {
            primarySessionRef: binding.runtime.primarySessionRef
          };
        },
        async steer() {},
        async abort() {
          return true;
        },
        async respondPermission() {}
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章模块增加 draft/published 状态，后端 API 支持保存草稿，列表默认隐藏草稿。" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "clarifying");
    const artifactDir = join(worktreePath, ".vela/tasks", taskId);
    mkdirSync(artifactDir, { recursive: true });
    writeFileSync(
      join(artifactDir, "plan.md"),
      [
        "# 交付计划",
        "",
        "## 已调查上下文",
        "- 后端目录 `backend/`，前端目录 `frontend/`。",
        "- 新迁移会放在 `backend/migrations/[timestamp]-add-status-to-articles.js`。",
        "- 需要修改 `backend/models/Article.js`、`backend/controllers/articles.js`、`frontend/src/routes/Profile/Profile.jsx`。",
        "",
        "## 实施步骤",
        "",
        "### 1. 后端模型",
        "- 修改 `backend/models/Article.js` 增加 status 字段。",
        "",
        "### 2. 后端控制器",
        "- 修改 `backend/controllers/articles.js` 过滤草稿可见性。",
        "",
        "### 3. 前端 Profile",
        "- 修改 `frontend/src/routes/Profile/Profile.jsx` 增加 Drafts Tab。",
        "",
        "## 验证方式",
        "- 测试 1：创建草稿成功，草稿不出现在公开列表。",
        "- 测试 2：作者可以在 Drafts Tab 看到自己的草稿。",
        "- 测试 3：非作者访问草稿详情返回 404。",
        "",
        "## 待确认点",
        "- 草稿时是否允许 title/description/body 为空：计划选择放宽校验，草稿可不全填。",
        "",
        "<!-- vela:plan-ready -->"
      ].join("\n")
    );

    const synced = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(synced.statusCode).toBe(200);
    expect(synced.json()).toMatchObject({ synced: true });
    expect(snapshot.json().task.stage).toBe("waiting_user");
    expect(snapshot.json().plan.files).toEqual(
      expect.arrayContaining([
        "backend/models/Article.js",
        "backend/controllers/articles.js",
        "frontend/src/routes/Profile/Profile.jsx"
      ])
    );
    expect(snapshot.json().plan.files).not.toContain("backend/");
    expect(snapshot.json().plan.files).not.toContain("frontend/");
    expect(snapshot.json().plan.files).not.toContain("backend/migrations/[timestamp]-add-status-to-articles.js");
    await app.close();
  });

  it("replaces older generated plan artifacts when the same-session workspace plan becomes ready", async () => {
    let worktreePath = "";
    const root = mkdtempSync(join(tmpdir(), "vela-api-workspace-plan-"));
    const databasePath = join(root, "vela.db");
    const app = buildApiApp({
      databasePath,
      clarificationGate: true,
      bindRuntime: ({ task, now }) => {
        const binding = pendingRuntimeBindingForTask(task.id, now);
        worktreePath = binding.worktree.path;
        return binding;
      },
      runtimeAdapter: {
        async startPlanning(binding) {
          return {
            primarySessionRef: binding.runtime.primarySessionRef
          };
        },
        async steer() {},
        async abort() {
          return true;
        },
        async respondPermission() {}
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "clarifying");

    const storage = createSqliteStorage({ databasePath });
    storage.migrate();
    storage.saveArtifact({
      taskId,
      kind: "context_manifest",
      payload: {
        schemaVersion: "vela.context.v1",
        files: [{ path: "frontend/src/routes/OldArticle.jsx", role: "old_context", reason: "generated before OpenCode planning" }],
        symbols: [],
        constraints: [],
        unknowns: []
      }
    });
    storage.saveArtifact({
      taskId,
      kind: "delivery_plan",
      payload: {
        schemaVersion: "vela.plan.v1",
        goal: "旧计划",
        files: ["frontend/src/routes/OldArticle.jsx"],
        steps: ["旧步骤"],
        outOfScope: [],
        verifyCommands: [{ command: "npm run test", required: true }],
        risks: ["旧 artifact，不应挡住 workspace plan。"]
      }
    });
    storage.close();

    const artifactDir = join(worktreePath, ".vela/tasks", taskId);
    mkdirSync(artifactDir, { recursive: true });
    writeFileSync(
      join(artifactDir, "plan.md"),
      [
        "# 交付计划",
        "",
        "## 预计修改文件",
        "- `frontend/src/routes/Article/Article.jsx`",
        "",
        "## 实施步骤",
        "- 在 Article 页面根据 body 计算字数。",
        "- 新增或更新行为测试覆盖字数展示。",
        "",
        "## 验证方式",
        "- `npm run test`",
        "",
        "<!-- vela:plan-ready -->"
      ].join("\n")
    );

    const synced = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const gates = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/artifact-gates` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(synced.statusCode).toBe(200);
    expect(synced.json()).toMatchObject({ synced: true });
    expect(gates.json().gates).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "delivery_plan", ready: true, source: "artifact_workspace" })])
    );
    expect(snapshot.json().task.stage).toBe("waiting_user");
    expect(snapshot.json().plan.files).toContain("frontend/src/routes/Article/Article.jsx");
    expect(snapshot.json().plan.files).not.toContain("frontend/src/routes/OldArticle.jsx");
    await app.close();
  });

  it("starts execution through the structured execute-plan endpoint", async () => {
    let worktreePath = "";
    let executionStarted = false;
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => {
        const binding = pendingRuntimeBindingForTask(task.id, now);
        worktreePath = binding.worktree.path;
        return binding;
      },
      runtimeAdapter: {
        async startPlanning(binding) {
          return {
            primarySessionRef: {
              ...binding.runtime.primarySessionRef,
              rawId: "ses_execute_plan"
            }
          };
        },
        async steer() {},
        async abort() {
          return true;
        },
        async respondPermission() {}
      },
      runTask: async ({ binding }) => {
        executionStarted = true;
        return {
          logs: ["executed from structured execute-plan action"],
          changeArtifact: {
            schemaVersion: "vela.change.v1",
            baseSha: binding.worktree.baseSha,
            headSha: "head",
            filesChanged: [{ path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" }],
            diffSummary: "modified Article.jsx",
            patch: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n+execute plan",
            forbiddenFilesTouched: [],
            riskFlags: [],
            auditStatus: "passed"
          },
          verifyReport: {
            schemaVersion: "vela.verify.v1",
            commands: [{ command: "npm run test", cwd: binding.worktree.path, required: true, exitCode: 0, durationMs: 1, status: "passed" }],
            status: "passed"
          }
        };
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "clarifying");
    const artifactDir = join(worktreePath, ".vela/tasks", taskId);
    mkdirSync(artifactDir, { recursive: true });
    writeFileSync(
      join(artifactDir, "plan.md"),
      [
        "# 交付计划",
        "",
        "## 预计修改文件",
        "- `frontend/src/routes/Article/Article.jsx`",
        "",
        "## 实施步骤",
        "- 在 Article 页面根据 body 计算字数。",
        "- 新增或更新行为测试覆盖字数展示。",
        "",
        "## 验证方式",
        "- `npm run test`",
        "",
        "<!-- vela:plan-ready -->"
      ].join("\n")
    );

    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const executed = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/execute-plan` });

    expect(snapshot.json().task.stage).toBe("waiting_user");
    expect(executed.statusCode, executed.body).toBe(202);
    expect(executed.json()).toMatchObject({ accepted: true });
    expect(executionStarted).toBe(true);
    await app.close();
  });

  it("does not hang plan acceptance when the OpenCode planning abort stalls", async () => {
    let worktreePath = "";
    let abortEntered = false;
    let executionStarted = false;
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      githubEnv: { VELA_OPENCODE_PLAN_ACCEPT_ABORT_TIMEOUT_MS: "1" },
      bindRuntime: ({ task, now }) => {
        const binding = pendingRuntimeBindingForTask(task.id, now);
        worktreePath = binding.worktree.path;
        return binding;
      },
      runtimeAdapter: {
        async startPlanning(binding) {
          return {
            primarySessionRef: {
              ...binding.runtime.primarySessionRef,
              rawId: "ses_stalled_abort_plan"
            }
          };
        },
        async steer() {},
        async abort() {
          abortEntered = true;
          return new Promise<boolean>(() => {});
        },
        async respondPermission() {}
      },
      runTask: async ({ binding }) => {
        executionStarted = true;
        return {
          logs: ["executed after bounded planning abort wait"],
          changeArtifact: {
            schemaVersion: "vela.change.v1",
            baseSha: binding.worktree.baseSha,
            headSha: "head",
            filesChanged: [{ path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" }],
            diffSummary: "modified Article.jsx",
            patch: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n+bounded abort",
            forbiddenFilesTouched: [],
            riskFlags: [],
            auditStatus: "passed"
          },
          verifyReport: {
            schemaVersion: "vela.verify.v1",
            commands: [{ command: "npm run test", cwd: binding.worktree.path, required: true, exitCode: 0, durationMs: 1, status: "passed" }],
            status: "passed"
          }
        };
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "clarifying");
    const artifactDir = join(worktreePath, ".vela/tasks", taskId);
    mkdirSync(artifactDir, { recursive: true });
    writeFileSync(
      join(artifactDir, "plan.md"),
      [
        "# 交付计划",
        "",
        "## 预计修改文件",
        "- `frontend/src/routes/Article/Article.jsx`",
        "",
        "## 实施步骤",
        "- 在 Article 页面计算字数和阅读时间。",
        "- 新增或更新行为测试覆盖字数和阅读时间展示。",
        "",
        "## 验证方式",
        "- `npm run test`",
        "",
        "<!-- vela:plan-ready -->"
      ].join("\n")
    );

    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const accepted = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/plan/accept` });
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });

    expect(snapshot.json().task.stage).toBe("waiting_user");
    expect(accepted.statusCode, accepted.body).toBe(202);
    expect(abortEntered).toBe(true);
    expect(executionStarted).toBe(true);
    expect(JSON.stringify(events.json())).toContain("runtime.planning_abort_timeout");
    await app.close();
  });

  it("syncs same-session planning artifacts during snapshot polling", async () => {
    let worktreePath = "";
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => {
        const binding = pendingRuntimeBindingForTask(task.id, now);
        worktreePath = binding.worktree.path;
        return binding;
      },
      runtimeAdapter: {
        async startPlanning(binding) {
          return {
            primarySessionRef: {
              ...binding.runtime.primarySessionRef,
              rawId: "ses_workspace_plan"
            }
          };
        },
        async steer() {},
        async abort() {
          return true;
        },
        async respondPermission() {}
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "clarifying");
    const artifactDir = join(worktreePath, ".vela/tasks", taskId);
    mkdirSync(artifactDir, { recursive: true });
    writeFileSync(
      join(artifactDir, "plan.md"),
      [
        "# 交付计划",
        "",
        "## 预计修改文件",
        "- `frontend/src/routes/Article/Article.jsx`",
        "",
        "## 实施步骤",
        "- 在 Article 页面根据 body 计算字数。",
        "- 新增或更新行为测试覆盖字数展示。",
        "",
        "## 验证方式",
        "- `npm run test`",
        "",
        "<!-- vela:plan-ready -->"
      ].join("\n")
    );

    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(snapshot.json().task.stage).toBe("waiting_user");
    expect(snapshot.json().plan.files).toContain("frontend/src/routes/Article/Article.jsx");
    expect(snapshot.json().artifacts.map((artifact: { kind: string }) => artifact.kind)).toEqual(
      expect.arrayContaining(["context_manifest", "delivery_plan"])
    );
    await app.close();
  });

  it("promotes a complete workspace plan when the ready marker is omitted", async () => {
    let worktreePath = "";
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => {
        const binding = pendingRuntimeBindingForTask(task.id, now);
        worktreePath = binding.worktree.path;
        return binding;
      },
      runtimeAdapter: {
        async startPlanning(binding) {
          return {
            primarySessionRef: {
              ...binding.runtime.primarySessionRef,
              rawId: "ses_workspace_plan_without_marker"
            }
          };
        },
        async steer() {},
        async abort() {
          return true;
        },
        async respondPermission() {}
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "Article 模型加 coverImage 字段，新建和编辑表单支持输入 URL，列表卡片和详情页展示封面图" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "clarifying");
    const artifactDir = join(worktreePath, ".vela/tasks", taskId);
    mkdirSync(artifactDir, { recursive: true });
    writeFileSync(
      join(artifactDir, "plan.md"),
      [
        "# 任务计划：Article 模型 coverImage 字段",
        "",
        "## 文件改动清单",
        "- `backend/models/Article.js`：新增 `coverImage` 字段。",
        "- `backend/controllers/articles.js`：创建和更新文章时读写 `coverImage`。",
        "- `frontend/src/components/ArticleEditorForm/ArticleEditorForm.jsx`：新增封面图 URL 输入。",
        "- `frontend/src/components/ArticlesPreview/ArticlesPreview.jsx`：列表卡片展示封面图。",
        "- `frontend/src/routes/Article/Article.jsx`：详情页展示封面图。",
        "",
        "## 实施步骤",
        "- 扩展 Article 数据模型和接口字段。",
        "- 打通编辑表单提交和详情读取。",
        "- 在列表卡片和详情页条件渲染封面图。",
        "- 新增或更新行为测试覆盖封面图提交和展示。",
        "",
        "## 验证方式",
        "- `npm run test`",
        "- `npm run build -w frontend`",
        "- 新建文章时输入封面 URL，提交后列表和详情显示图片。",
        "",
        "## 风险边界",
        "- 不引入图片上传能力，仅支持外部 URL。"
      ].join("\n")
    );

    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(snapshot.json().task.stage).toBe("waiting_user");
    expect(snapshot.json().plan.files).toEqual(
      expect.arrayContaining([
        "backend/models/Article.js",
        "frontend/src/components/ArticleEditorForm/ArticleEditorForm.jsx",
        "frontend/src/components/ArticlesPreview/ArticlesPreview.jsx",
        "frontend/src/routes/Article/Article.jsx"
      ])
    );
    await app.close();
  });

  it("does not promote a partially written workspace plan before the ready marker", async () => {
    let worktreePath = "";
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => {
        const binding = pendingRuntimeBindingForTask(task.id, now);
        worktreePath = binding.worktree.path;
        return binding;
      },
      runtimeAdapter: {
        async startPlanning(binding) {
          return {
            primarySessionRef: {
              ...binding.runtime.primarySessionRef,
              rawId: "ses_partial_workspace_plan"
            }
          };
        },
        async steer() {},
        async abort() {
          return true;
        },
        async respondPermission() {}
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "clarifying");
    const artifactDir = join(worktreePath, ".vela/tasks", taskId);
    mkdirSync(artifactDir, { recursive: true });
    writeFileSync(
      join(artifactDir, "plan.md"),
      [
        "# 交付计划",
        "",
        "## 预计修改文件",
        "- `frontend/src/routes/Article/Article.jsx`",
        "",
        "## 实施步骤",
        "- 正在探索 Article 页面。"
      ].join("\n")
    );

    const synced = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(synced.json()).toMatchObject({ synced: false });
    expect(snapshot.json().task.stage).toBe("clarifying");
    expect(snapshot.json().plan).toBeNull();
    await app.close();
  });

  it("rejects plan acceptance when the planning session already modified product files", async () => {
    let worktreePath = "";
    let executionStarted = false;
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => {
        const binding = pendingRuntimeBindingForTask(task.id, now);
        worktreePath = binding.worktree.path;
        return binding;
      },
      runtimeAdapter: {
        async startPlanning(binding) {
          return {
            primarySessionRef: {
              ...binding.runtime.primarySessionRef,
              rawId: "ses_dirty_planning"
            }
          };
        },
        async steer() {},
        async abort() {
          return true;
        },
        async respondPermission() {}
      },
      runTask: async () => {
        executionStarted = true;
        throw new Error("execution must not start when planning dirtied product files");
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "clarifying");
    const artifactDir = join(worktreePath, ".vela/tasks", taskId);
    mkdirSync(artifactDir, { recursive: true });
    writeFileSync(
      join(artifactDir, "plan.md"),
      [
        "# 交付计划",
        "",
        "## 预计修改文件",
        "- `frontend/src/routes/Article/Article.jsx`",
        "",
        "## 实施步骤",
        "- 在 Article 页面根据 body 计算字数。",
        "- 新增或更新行为测试覆盖字数展示。",
        "",
        "## 验证方式",
        "- `npm run test`",
        "",
        "<!-- vela:plan-ready -->"
      ].join("\n")
    );
    writeFileSync(join(worktreePath, "frontend/src/routes/Article/Article.jsx"), "export default function Article(){return 'modified too early'};\n");
    const synced = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/artifact-gates/sync` });

    const accepted = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/plan/accept` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });

    expect(synced.statusCode).toBe(200);
    expect(accepted.statusCode).toBe(409);
    expect(accepted.json()).toMatchObject({
      error: "planning session modified product files before plan acceptance",
      dirtyFiles: expect.arrayContaining(["frontend/src/routes/Article/Article.jsx"])
    });
    expect(snapshot.json().task.stage).toBe("waiting_user");
    expect(JSON.stringify(events.json())).toContain("planning_modified_product_files");
    expect(executionStarted).toBe(false);
    await app.close();
  });

  it("returns same-session artifact workspace markdown for OpenCode shell drill-down", async () => {
    let worktreePath = "";
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      bindRuntime: ({ task, now }) => {
        const binding = pendingRuntimeBindingForTask(task.id, now);
        worktreePath = binding.worktree.path;
        return binding;
      },
      runtimeAdapter: {
        async startPlanning(binding) {
          return {
            primarySessionRef: {
              ...binding.runtime.primarySessionRef,
              rawId: "ses_artifact_workspace"
            }
          };
        },
        async steer() {},
        async abort() {
          return true;
        },
        async respondPermission() {}
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "clarifying");
    const artifactDir = join(worktreePath, ".vela/tasks", taskId);
    mkdirSync(artifactDir, { recursive: true });
    writeFileSync(join(artifactDir, "plan.md"), "# 交付计划\n\n- 修改 `frontend/src/routes/Article/Article.jsx`\n");

    const response = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/artifact-workspace` });

    expect(response.statusCode).toBe(200);
    expect(response.headers["access-control-allow-origin"]).toBe("*");
    expect(response.json()).toMatchObject({
      schemaVersion: "vela.artifact_workspace.v1",
      taskId,
      sessionContinuity: "same_primary_session",
      root: `.vela/tasks/${taskId}`,
      files: [
        expect.objectContaining({ key: "plan", label: "计划", path: `.vela/tasks/${taskId}/plan.md`, content: expect.stringContaining("# 交付计划") })
      ]
    });
    expect(JSON.stringify(response.json())).not.toContain("ses_artifact_workspace");
    await app.close();
  });

  it("redirects the protected product shell opener to the bound OpenCode app session", async () => {
    let worktreePath = "";
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: false,
      opencodeAppUrl: "http://127.0.0.1:5174/",
      bindRuntime: ({ task, now }) => {
        const binding = runtimeBindingForTask(task.id, now);
        worktreePath = binding.worktree.path;
        return binding;
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "executing");
    const routePath = `/${base64UrlEncode(worktreePath)}/session/ses_primary_secret`;

    const response = await app.inject({
      method: "GET",
      url: `/api/tasks/${taskId}/shell-open?vela_home_url=${encodeURIComponent("http://127.0.0.1:5173")}`
    });

    expect(response.statusCode).toBe(302);
    const location = new URL(String(response.headers.location));
    expect(`${location.origin}${location.pathname}`).toBe(`http://127.0.0.1:5174${routePath}`);
    expect(location.searchParams.get("server_url")).toBe("http://127.0.0.1:4096");
    expect(location.searchParams.get("vela_task_id")).toBe(taskId);
    expect(location.searchParams.get("vela_api_url")).toBe("http://localhost:80");
    expect(location.searchParams.get("vela_home_url")).toBe("http://127.0.0.1:5173");
    await app.close();
  });

  it("does not redirect the protected product shell opener to an unbound OpenCode new-session route", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      opencodeAppUrl: "http://127.0.0.1:5174/",
      bindRuntime: ({ task, now }) => pendingRuntimeBindingForTask(task.id, now),
      runtimeAdapter: {
        async startPlanning() {},
        async steer() {},
        async abort() {
          return true;
        },
        async respondPermission() {}
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    const response = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/shell-open` });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: "TASK_SESSION_NOT_BOUND" });
    expect(response.headers.location).toBeUndefined();
    await app.close();
  });

  it("can expose native OpenCode chrome on protected shell links for development", async () => {
    let worktreePath = "";
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: false,
      opencodeAppUrl: "http://127.0.0.1:5174/",
      exposeOpenCodeShellChrome: true,
      bindRuntime: ({ task, now }) => {
        const binding = runtimeBindingForTask(task.id, now);
        worktreePath = binding.worktree.path;
        return binding;
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;
    await waitForTaskStage(app, taskId, "executing");
    const routePath = `/${base64UrlEncode(worktreePath)}/session/ses_primary_secret`;

    const response = await app.inject({
      method: "GET",
      url: `/api/tasks/${taskId}/shell-open`
    });

    expect(response.statusCode).toBe(302);
    const location = new URL(String(response.headers.location));
    expect(`${location.origin}${location.pathname}`).toBe(`http://127.0.0.1:5174${routePath}`);
    expect(location.searchParams.get("vela_debug_chrome")).toBe("1");
    await app.close();
  });

  it("creates a PR artifact from a pr_ready task and returns the existing PR on retry", async () => {
    const createPrCalls: string[] = [];
    const root = mkdtempSync(join(tmpdir(), "vela-api-delivery-memory-"));
    const databasePath = join(root, "vela.db");
    const app = buildApiApp({
      databasePath,
      clarificationGate: true,
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now),
      runTask: async ({ binding }) => ({
        changeArtifact: {
          schemaVersion: "vela.change.v1",
          baseSha: binding.worktree.baseSha,
          headSha: "head",
          filesChanged: [
            { path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" },
            { path: "frontend/src/routes/Article/Article.test.jsx", changeType: "add" }
          ],
          diffSummary: "modified Article.jsx",
          patch: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n+pr patch",
          forbiddenFilesTouched: [],
          riskFlags: [],
          auditStatus: "passed"
        },
        verifyReport: {
          schemaVersion: "vela.verify.v1",
          commands: [{ command: "pnpm test", cwd: binding.worktree.path, required: true, exitCode: 0, durationMs: 1, status: "passed" }],
          status: "passed"
        }
      }),
      createPr: async ({ task, binding }) => {
        createPrCalls.push(task.id);
        return {
          schemaVersion: "vela.pr.v1",
          provider: "github",
          owner: "Disaster-Terminator",
          repo: "conduit-realworld-example-app",
          branch: binding.worktree.branch,
          commitSha: "commit-sha",
          url: `https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/${createPrCalls.length}`,
          status: "created"
        };
      },
      runtimeAdapter: {
        steer: async () => undefined,
        abort: async () => true,
        respondPermission: async () => undefined
      }
    });
    const taskId = await createAcceptedPlanTask(app);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });

    const first = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/pr` });
    const second = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/create-pr` });
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });

    expect(first.statusCode).toBe(200);
    expect(first.json().task.stage).toBe("pr_created");
    expect(first.json().artifact.kind).toBe("pr_artifact");
    expect(first.json().pr.url).toContain("/pull/1");
    expect(second.statusCode).toBe(200);
    expect(second.json().idempotent).toBe(true);
    expect(second.json().pr.url).toContain("/pull/1");
    expect(createPrCalls).toEqual([taskId]);
    expect(snapshot.json().pr).toEqual({ status: "created", url: first.json().pr.url });
    expect(JSON.stringify(first.json())).not.toContain("GITHUB_TOKEN");
    await app.close();

    const store = createSqliteStorage({ databasePath });
    store.migrate();
    const [memory] = store.listDeliveryMemories();
    expect(memory).toMatchObject({
      taskId,
      requirementSummary: expect.stringContaining("文章详情页"),
      decisions: expect.arrayContaining([expect.stringContaining("frontend")]),
      moduleMap: expect.arrayContaining([expect.objectContaining({ path: "frontend/src/routes/Article/Article.jsx" })]),
      verification: expect.arrayContaining([expect.stringContaining("pnpm test")])
    });
    store.close();

    const appWithMemory = buildApiApp({ databasePath, clarificationGate: true });
    const similar = await appWithMemory.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页增加阅读时间提示" }
    });
    expect(similar.json().deliveryMemoryHints).toEqual([
      expect.objectContaining({
        taskId,
        requirementSummary: expect.stringContaining("文章详情页")
      })
    ]);
    await appWithMemory.close();
  });

  it("returns an explicit 501 when a pr_ready task has no PR provider configured", async () => {
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      githubEnv: {},
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now),
      runTask: async ({ binding }) => ({
        changeArtifact: {
          schemaVersion: "vela.change.v1",
          baseSha: binding.worktree.baseSha,
          headSha: "head",
          filesChanged: [
            { path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" },
            { path: "frontend/src/routes/Article/Article.test.jsx", changeType: "add" }
          ],
          diffSummary: "modified Article.jsx",
          patch: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n+pr unavailable patch",
          forbiddenFilesTouched: [],
          riskFlags: [],
          auditStatus: "passed"
        },
        verifyReport: {
          schemaVersion: "vela.verify.v1",
          commands: [{ command: "pnpm test", cwd: binding.worktree.path, required: true, exitCode: 0, durationMs: 1, status: "passed" }],
          status: "passed"
        }
      })
    });
    const taskId = await createAcceptedPlanTask(app);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });

    const response = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/pr` });

    expect(response.statusCode).toBe(501);
    expect(response.json()).toEqual({ error: "github PR creation is not wired through the API yet" });
    await app.close();
  });

  it("uses the built-in GitHub PR provider without returning backend credentials", async () => {
    const gitCalls: Array<{ cwd: string; args: string[] }> = [];
    const prRequests: Array<{ url: string; init?: RequestInit }> = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      githubEnv: {
        VELA_GITHUB_TOKEN: "server-only-token",
        VELA_GITHUB_REPO: "Disaster-Terminator/conduit-realworld-example-app",
        VELA_GITHUB_BASE_BRANCH: "main"
      },
      gitRun: (cwd, args) => {
        gitCalls.push({ cwd, args });
        return { stdout: args[0] === "rev-parse" ? "commit-sha\n" : "" };
      },
      fetch: async (url, init) => {
        prRequests.push({ url: String(url), init });
        return new Response(
          JSON.stringify({
            number: 9,
            html_url: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/9"
          }),
          { status: 201, headers: { "content-type": "application/json" } }
        );
      },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now),
      runTask: async ({ binding }) => ({
        changeArtifact: {
          schemaVersion: "vela.change.v1",
          baseSha: binding.worktree.baseSha,
          headSha: "head",
          filesChanged: [
            { path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" },
            { path: "frontend/src/routes/Article/Article.test.jsx", changeType: "add" }
          ],
          diffSummary: "modified Article.jsx",
          patch: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n+github patch",
          forbiddenFilesTouched: [],
          riskFlags: [],
          auditStatus: "passed"
        },
        verifyReport: {
          schemaVersion: "vela.verify.v1",
          commands: [{ command: "pnpm test", cwd: binding.worktree.path, required: true, exitCode: 0, durationMs: 1, status: "passed" }],
          status: "passed"
        }
      })
    });
    const taskId = await createAcceptedPlanTask(app);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });

    const response = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/pr`,
      payload: { title: "Ship word count", body: "Verified by Vela" }
    });

    expect(response.statusCode).toBe(200);
    expect(gitCalls.map((call) => call.args)).toEqual([
      ["add", "-A"],
      ["commit", "-m", "Vela: 文章详情页新增字数统计"],
      ["rev-parse", "HEAD"],
      ["push", "origin", `vela/${taskId}`]
    ]);
    expect(prRequests).toHaveLength(1);
    expect(prRequests[0]?.url).toBe("https://api.github.com/repos/Disaster-Terminator/conduit-realworld-example-app/pulls");
    expect(JSON.parse(String(prRequests[0]?.init?.body))).toMatchObject({
      title: "Ship word count",
      head: `vela/${taskId}`,
      base: "main",
      body: "Verified by Vela"
    });
    expect(response.json().pr.url).toContain("/pull/9");
    expect(JSON.stringify(response.json())).not.toContain("server-only-token");
    await app.close();
  });

  it("uses gh CLI PR provider when configured for local OAuth", async () => {
    const gitCalls: Array<{ cwd: string; args: string[] }> = [];
    const ghCalls: Array<{ cwd: string; args: string[] }> = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      githubEnv: {
        VELA_GITHUB_PR_PROVIDER: "gh",
        VELA_GITHUB_REPO: "Disaster-Terminator/conduit-realworld-example-app",
        VELA_GITHUB_BASE_BRANCH: "main"
      },
      gitRun: (cwd, args) => {
        gitCalls.push({ cwd, args });
        return { stdout: args[0] === "rev-parse" ? "commit-sha\n" : "" };
      },
      ghRun: (cwd, args) => {
        ghCalls.push({ cwd, args });
        return { stdout: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/10\n" };
      },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now),
      runTask: async ({ binding }) => ({
        changeArtifact: {
          schemaVersion: "vela.change.v1",
          baseSha: binding.worktree.baseSha,
          headSha: "head",
          filesChanged: [
            { path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" },
            { path: "frontend/src/routes/Article/Article.test.jsx", changeType: "add" }
          ],
          diffSummary: "modified Article.jsx",
          patch: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n+gh patch",
          forbiddenFilesTouched: [],
          riskFlags: [],
          auditStatus: "passed"
        },
        verifyReport: {
          schemaVersion: "vela.verify.v1",
          commands: [{ command: "pnpm test", cwd: binding.worktree.path, required: true, exitCode: 0, durationMs: 1, status: "passed" }],
          status: "passed"
        }
      })
    });
    const taskId = await createAcceptedPlanTask(app);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });

    const response = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/pr`,
      payload: { title: "Ship word count", body: "Verified by Vela" }
    });

    expect(response.statusCode).toBe(200);
    expect(gitCalls.map((call) => call.args)).toContainEqual(["push", "origin", `vela/${taskId}`]);
    expect(ghCalls.map((call) => call.args)).toEqual([
      [
        "pr",
        "create",
        "--repo",
        "Disaster-Terminator/conduit-realworld-example-app",
        "--head",
        `vela/${taskId}`,
        "--base",
        "main",
        "--title",
        "Ship word count",
        "--body",
        "Verified by Vela"
      ]
    ]);
    expect(response.json().pr.url).toContain("/pull/10");
    expect(JSON.stringify(response.json())).not.toContain("GITHUB_TOKEN");
    await app.close();
  });

  it("uses gh CLI PR provider with repository inferred from the runtime worktree remote", async () => {
    const gitCalls: Array<{ cwd: string; args: string[] }> = [];
    const ghCalls: Array<{ cwd: string; args: string[] }> = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      clarificationGate: true,
      githubEnv: {
        VELA_GITHUB_BASE_BRANCH: "main"
      },
      gitRun: (cwd, args) => {
        gitCalls.push({ cwd, args });
        if (args.join(" ") === "remote get-url origin") {
          return { stdout: "git@github.com:Disaster-Terminator/conduit-realworld-example-app.git\n" };
        }
        return { stdout: args[0] === "rev-parse" ? "commit-sha\n" : "" };
      },
      ghRun: (cwd, args) => {
        ghCalls.push({ cwd, args });
        return { stdout: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/11\n" };
      },
      bindRuntime: ({ task, now }) => runtimeBindingForTask(task.id, now),
      runTask: async ({ binding }) => ({
        changeArtifact: {
          schemaVersion: "vela.change.v1",
          baseSha: binding.worktree.baseSha,
          headSha: "head",
          filesChanged: [
            { path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" },
            { path: "frontend/src/routes/Article/Article.test.jsx", changeType: "add" }
          ],
          diffSummary: "modified Article.jsx",
          patch: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n+gh inferred patch",
          forbiddenFilesTouched: [],
          riskFlags: [],
          auditStatus: "passed"
        },
        verifyReport: {
          schemaVersion: "vela.verify.v1",
          commands: [{ command: "pnpm test", cwd: binding.worktree.path, required: true, exitCode: 0, durationMs: 1, status: "passed" }],
          status: "passed"
        }
      })
    });
    const taskId = await createAcceptedPlanTask(app);
    await app.inject({ method: "POST", url: `/api/tasks/${taskId}/run` });

    const response = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/pr`,
      payload: { title: "Ship word count", body: "Verified by Vela" }
    });

    expect(response.statusCode).toBe(200);
    expect(gitCalls.map((call) => call.args)).toContainEqual(["remote", "get-url", "origin"]);
    expect(ghCalls.map((call) => call.args)).toEqual([
      [
        "pr",
        "create",
        "--repo",
        "Disaster-Terminator/conduit-realworld-example-app",
        "--head",
        `vela/${taskId}`,
        "--base",
        "main",
        "--title",
        "Ship word count",
        "--body",
        "Verified by Vela"
      ]
    ]);
    expect(response.json().pr.url).toContain("/pull/11");
    await app.close();
  });

  it("exposes honest diff, log, and permission endpoints before execution has produced changes", async () => {
    const app = buildApiApp({ databasePath: ":memory:" });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    const diff = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/diff` });
    const logs = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/logs` });
    const permissions = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/permissions` });

    expect(diff.statusCode).toBe(200);
    expect(diff.json()).toEqual({ files: [], unifiedDiff: "", source: "no_change_artifact" });
    expect(logs.statusCode).toBe(200);
    expect(logs.json().events.length).toBeGreaterThan(0);
    expect(logs.json().text).toContain("message_received");
    expect(permissions.statusCode).toBe(200);
    expect(permissions.json()).toEqual({ permissions: [] });
    await app.close();
  });

  it("runs verification from the current DSL when a workspace cwd is supplied", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "vela-api-verify-"));
    mkdirSync(join(workspace, "frontend"));
    writeFileSync(join(workspace, "package.json"), JSON.stringify({ scripts: { test: "vitest" } }));
    writeFileSync(join(workspace, "frontend", "package.json"), JSON.stringify({ scripts: { build: "vite build" } }));
    const app = buildApiApp({
      databasePath: ":memory:",
      verifyRun: (command, cwd) => ({ exitCode: 0, stdout: `${command} in ${cwd}`, stderr: "" })
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    const response = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/verify`,
      payload: { cwd: workspace }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().task.stage).toBe("verified");
    expect(response.json().artifact.kind).toBe("verify_report");
    expect(response.json().report.commands.map((command: { status: string }) => command.status)).toEqual(["passed", "passed"]);
    await app.close();
  });

  it("runs verification from the task runtime worktree when bound and ignores frontend cwd", async () => {
    const runtimeWorkspace = mkdtempSync(join(tmpdir(), "vela-api-runtime-verify-"));
    const ignoredWorkspace = mkdtempSync(join(tmpdir(), "vela-api-ignored-verify-"));
    mkdirSync(join(runtimeWorkspace, "frontend"));
    writeFileSync(join(runtimeWorkspace, "package.json"), JSON.stringify({ scripts: { test: "vitest" } }));
    writeFileSync(join(runtimeWorkspace, "frontend", "package.json"), JSON.stringify({ scripts: { build: "vite build" } }));
    const verifyCwds: string[] = [];
    const app = buildApiApp({
      databasePath: ":memory:",
      bindRuntime: ({ task, now }) => ({
        ...runtimeBindingForTask(task.id, now),
        worktree: {
          id: `worktree-${task.id}`,
          path: runtimeWorkspace,
          branch: `vela/${task.id}`,
          baseSha: "base"
        }
      }),
      verifyRun: (_command, cwd) => {
        verifyCwds.push(cwd);
        return { exitCode: 0, stdout: "ok", stderr: "" };
      }
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    const response = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/verify`,
      payload: { cwd: ignoredWorkspace }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().task.stage).toBe("verified");
    expect(verifyCwds).toEqual([runtimeWorkspace, runtimeWorkspace]);
    expect(JSON.stringify(response.json())).not.toContain(ignoredWorkspace);
    await app.close();
  });

  it("returns explicit precondition failures for abort and PR controls", async () => {
    const app = buildApiApp({ databasePath: ":memory:" });
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { requirement: "文章详情页新增字数统计" }
    });
    const taskId = created.json().task.id;

    const abort = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/abort` });
    const cancelAlias = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/cancel` });
    const pr = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/pr` });
    const createPrAlias = await app.inject({ method: "POST", url: `/api/tasks/${taskId}/create-pr` });

    expect(abort.statusCode).toBe(409);
    expect(abort.json()).toEqual({ error: "no active execution to abort" });
    expect(cancelAlias.statusCode).toBe(409);
    expect(pr.statusCode).toBe(409);
    expect(pr.json()).toEqual({ error: "task is not ready for PR creation" });
    expect(createPrAlias.statusCode).toBe(409);
    await app.close();
  });
});

function runtimeBindingForTask(taskId: string, now: string) {
  const worktreePath = createGitWorktreeFixture();
  return {
    schemaVersion: "vela.runtime_binding.v1" as const,
    id: `runtime-${taskId}`,
    taskId,
    worktree: {
      id: `worktree-${taskId}`,
      path: worktreePath,
      branch: `vela/${taskId}`,
      baseSha: git(worktreePath, "rev-parse", "HEAD")
    },
    runtime: {
      kind: "opencode" as const,
      status: "executing" as const,
      ownership: "managed" as const,
      serverProcessRef: {
        provider: "opencode-server",
        rawId: "pid:1234",
        serverUrl: "http://127.0.0.1:4096"
      },
      primarySessionRef: {
        provider: "opencode",
        rawId: "ses_primary_secret",
        serverUrl: "http://127.0.0.1:4096"
      }
    },
    createdAt: now,
    updatedAt: now
  };
}

function pendingRuntimeBindingForTask(taskId: string, now: string) {
  const binding = runtimeBindingForTask(taskId, now);
  return {
    ...binding,
    runtime: {
      ...binding.runtime,
      primarySessionRef: {
        ...binding.runtime.primarySessionRef,
        rawId: `pending-${taskId}`
      }
    }
  };
}

function createGitWorktreeFixture(): string {
  const root = mkdtempSync(join(tmpdir(), "vela-api-default-runner-"));
  const files = {
    "frontend/src/routes/Article/Article.jsx": "export default function Article(){return 'article'};\n",
    "frontend/src/components/ArticleMeta/ArticleMeta.jsx": "export function ArticleMeta(){return null;}\n",
    "frontend/src/components/ArticleTags/ArticleTags.jsx": "export function ArticleTags(){return null;}\n",
    "frontend/src/components/ArticleAuthorButtons/ArticleAuthorButtons.jsx": "export function ArticleAuthorButtons(){return null;}\n",
    "frontend/src/components/ArticlesPreview/ArticlesPreview.jsx": "export function ArticlesPreview(){return null;}\n",
    "frontend/src/routes/HomeArticles.jsx": "export default function HomeArticles(){return null;}\n",
    "frontend/src/components/PopularTags/PopularTags.jsx": "export function PopularTags(){return null;}\n",
    "frontend/src/services/getTags.js": "export async function getTags(){return [];}\n",
    "frontend/src/routes/Profile/Profile.jsx": "export default function Profile(){return null;}\n",
    "frontend/src/routes/Profile/ProfileArticles.jsx": "export function ProfileArticles(){return null;}\n",
    "frontend/src/routes/Profile/ProfileFavArticles.jsx": "export function ProfileFavArticles(){return null;}\n"
  };
  for (const [path, contents] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), contents);
  }
  writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { test: "vitest" }, workspaces: ["frontend"] }));
  mkdirSync(join(root, "frontend"), { recursive: true });
  writeFileSync(join(root, "frontend/package.json"), JSON.stringify({ scripts: { build: "vite build" } }));
  git(root, "init");
  git(root, "config", "user.email", "vela@example.test");
  git(root, "config", "user.name", "Vela Test");
  git(root, "add", ".");
  git(root, "commit", "-m", "initial");
  return root;
}

function writeArticleImplementationAndTest(worktree: string, label: string): void {
  writeFileSync(join(worktree, "frontend/src/routes/Article/Article.jsx"), `export default function Article(){return ${JSON.stringify(label)}};\n`);
  writeFileSync(
    join(worktree, "frontend/src/routes/Article/Article.test.jsx"),
    [
      "import Article from './Article.jsx';",
      "",
      `it(${JSON.stringify(`renders ${label}`)}, () => {`,
      "  expect(Article()).toBeTruthy();",
      "});",
      ""
    ].join("\n")
  );
}

function base64UrlEncode(value: string): string {
  return Buffer.from(value, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

function withServerLaunchQuery(href: string, serverUrl: string, taskId: string, velaApiUrl: string): string {
  const url = new URL(href);
  url.searchParams.set("server_url", serverUrl);
  url.searchParams.set("vela_task_id", taskId);
  url.searchParams.set("vela_api_url", velaApiUrl);
  return url.toString();
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function opencodeEventStream(events: Array<Record<string, unknown>>): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const event of events) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      }
      controller.close();
    }
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

async function createAcceptedPlanTask(app: ReturnType<typeof buildApiApp>): Promise<string> {
  const taskId = await createWaitingPlanTask(app);
  await app.inject({ method: "POST", url: `/api/tasks/${taskId}/plan/accept` });
  return taskId;
}

async function createWaitingPlanTask(app: ReturnType<typeof buildApiApp>): Promise<string> {
  const created = await app.inject({
    method: "POST",
    url: "/api/tasks",
    payload: { requirement: "文章详情页新增字数统计" }
  });
  const taskId = created.json().task.id;
  await waitForTaskStage(app, taskId, "clarifying");
  await app.inject({
    method: "POST",
    url: `/api/tasks/${taskId}/clarifications`,
    payload: {
      answers: [
        { slot: "placement", value: "正文下方" },
        { slot: "emptyBodyBehavior", value: "正文为空时显示 0 字" }
      ]
    }
  });
  await waitForTaskStage(app, taskId, "waiting_user");
  return taskId;
}

async function waitForTaskStage(app: ReturnType<typeof buildApiApp>, taskId: string, stage: string): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
    if (snapshot.json().task.stage === stage) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const snapshot = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/snapshot` });
  throw new Error(`Task ${taskId} did not reach ${stage}; current stage is ${snapshot.json().task.stage}`);
}

async function waitForTaskEvent(
  app: ReturnType<typeof buildApiApp>,
  taskId: string,
  predicate: (event: { payload?: { subtype?: string; code?: string } }) => boolean
): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const events = await app.inject({ method: "GET", url: `/api/tasks/${taskId}/events` });
    if (events.json().events.some(predicate)) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Task ${taskId} did not record expected event`);
}

async function waitForCondition(predicate: () => boolean, message: string): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(message);
}
