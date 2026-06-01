import { describe, expect, it, vi } from "vitest";
import type { ExecutionContract, RequirementDsl } from "@vela/core";
import {
  buildVelaArtifactWorkspace,
  buildStagePermissionRules,
  buildVelaExecutionPrompt,
  buildVelaPlanningPrompt,
  createOpenCodeHttpClient,
  createTaskScopedOpenCodeServer,
  isPendingOpenCodeSessionRef,
  openCodePermissionProfiles,
  resolveOpenCodeExecutionSession,
  subscribeOpenCodeEvents,
  translateOpenCodeEvent
} from "../src/index.js";

describe("OpenCode runner adapter", () => {
  it("uses the official OpenCode SDK transport by default", async () => {
    const requests: Array<{ url: string; method: string; directory: string | null; body?: unknown }> = [];
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const request = new Request(url, init);
      const requestUrl = new URL(request.url);
      const bodyText = request.method === "GET" ? "" : await request.text();
      requests.push({
        url: request.url,
        method: request.method,
        directory: request.headers.get("x-opencode-directory"),
        body: bodyText ? JSON.parse(bodyText) : undefined
      });

      if (requestUrl.pathname === "/session" && request.method === "POST") {
        return jsonResponse({ id: "ses_sdk_default", parentID: null, title: "Task root" });
      }
      if (requestUrl.pathname === "/session/status") {
        return jsonResponse({ ses_sdk_default: { type: "idle" } });
      }
      if (requestUrl.pathname === "/session/ses_sdk_default/diff") {
        return jsonResponse([{ path: "README.md" }]);
      }
      if (requestUrl.pathname === "/session/ses_sdk_default/prompt_async") {
        return new Response(null, { status: 204 });
      }
      return jsonResponse(true);
    });

    const client = createOpenCodeHttpClient({
      baseUrl: "http://127.0.0.1:4096/",
      worktreePath: "/tmp/vela-worktree",
      fetch
    });

    const session = await client.createSession({ title: "Task root" });
    await client.promptAsync(session.id, {
      agent: "build",
      model: { providerID: "litellm-cloud", modelID: "doubao-seed-2.0-lite" },
      parts: [{ type: "text", text: "Run" }]
    });
    const status = await client.getSessionStatus();
    await client.abort(session.id);
    const diff = await client.getDiff(session.id);
    await client.dispose();

    expect(status).toEqual({ ses_sdk_default: { type: "idle" } });
    expect(diff).toEqual([{ path: "README.md" }]);
    expect(requests.map((request) => `${request.method} ${request.url}`)).toEqual([
      "POST http://127.0.0.1:4096/session",
      "POST http://127.0.0.1:4096/session/ses_sdk_default/prompt_async",
      "GET http://127.0.0.1:4096/session/status?directory=%2Ftmp%2Fvela-worktree",
      "POST http://127.0.0.1:4096/session/ses_sdk_default/abort",
      "GET http://127.0.0.1:4096/session/ses_sdk_default/diff?directory=%2Ftmp%2Fvela-worktree",
      "POST http://127.0.0.1:4096/instance/dispose"
    ]);
    expect(
      requests.every((request) => {
        const requestUrl = new URL(request.url);
        const headerDirectory = request.directory ? decodeURIComponent(request.directory) : undefined;
        return headerDirectory === "/tmp/vela-worktree" || requestUrl.searchParams.get("directory") === "/tmp/vela-worktree";
      })
    ).toBe(true);
    expect(requests[1]?.body).toEqual({
      agent: "build",
      model: { providerID: "litellm-cloud", modelID: "doubao-seed-2.0-lite" },
      parts: [{ type: "text", text: "Run" }]
    });
  });

  it("uses an injected OpenCode SDK transport before raw HTTP fallback", async () => {
    const calls: string[] = [];
    const client = createOpenCodeHttpClient({
      baseUrl: "http://127.0.0.1:4096/",
      worktreePath: "/tmp/vela-worktree",
      sdkFactory: (input) => {
        calls.push(`factory:${input.baseUrl}:${input.directory}`);
        return {
          async createSession(sessionInput) {
            calls.push(`create:${sessionInput.title}:${sessionInput.permission?.length ?? 0}`);
            return { id: "ses_sdk", title: sessionInput.title };
          },
          async promptAsync(sessionId, promptInput) {
            calls.push(`prompt:${sessionId}:${promptInput.agent}`);
          },
          async getSessionStatus() {
            calls.push("status");
            return { ses_sdk: { type: "idle" } };
          },
          async abort(sessionId) {
            calls.push(`abort:${sessionId}`);
            return true;
          },
          async getDiff(sessionId) {
            calls.push(`diff:${sessionId}`);
            return [{ path: "README.md" }];
          },
          async dispose() {
            calls.push("dispose");
            return true;
          }
        };
      }
    });

    const session = await client.createSession({
      title: "Task root",
      permission: buildStagePermissionRules("execution")
    });
    await client.promptAsync(session.id, { agent: "build", parts: [{ type: "text", text: "Run" }] });
    const status = await client.getSessionStatus();
    await client.abort(session.id);
    const diff = await client.getDiff(session.id);
    await client.dispose();

    expect(calls).toEqual([
      "factory:http://127.0.0.1:4096:/tmp/vela-worktree",
      "create:Task root:16",
      "prompt:ses_sdk:build",
      "status",
      "abort:ses_sdk",
      "diff:ses_sdk",
      "dispose"
    ]);
    expect(status).toEqual({ ses_sdk: { type: "idle" } });
    expect(diff).toEqual([{ path: "README.md" }]);
  });

  it("keeps the task planning profile read-mostly and only allows Vela artifact writes", () => {
    const rules = buildStagePermissionRules("task");

    expect(rules).toEqual(
      expect.arrayContaining([
        { permission: "read", pattern: "*", action: "allow" },
        { permission: "glob", pattern: "*", action: "allow" },
        { permission: "grep", pattern: "*", action: "allow" },
        { permission: "question", pattern: "*", action: "allow" },
        { permission: "edit", pattern: ".vela/tasks/**", action: "allow" },
        { permission: "write", pattern: ".vela/tasks/**", action: "allow" },
        { permission: "edit", pattern: "*", action: "deny" },
        { permission: "write", pattern: "*", action: "deny" },
        { permission: "bash", pattern: "*", action: "deny" },
        { permission: "task", pattern: "*", action: "deny" },
        { permission: "todowrite", pattern: "*", action: "deny" }
      ])
    );
    expect(rules).not.toContainEqual({ permission: "edit", pattern: "*", action: "allow" });
    expect(rules).not.toContainEqual({ permission: "write", pattern: "*", action: "allow" });
  });

  it("can scope planning artifact writes to an absolute task worktree without opening source edits", () => {
    const rules = buildStagePermissionRules("task", { worktreePath: "/tmp/vela-worktree" });

    expect(rules).toContainEqual({ permission: "edit", pattern: "/tmp/vela-worktree/.vela/tasks/**", action: "allow" });
    expect(rules).toContainEqual({ permission: "write", pattern: "/tmp/vela-worktree/.vela/tasks/**", action: "allow" });
    expect(rules).toContainEqual({ permission: "external_directory", pattern: "/tmp/vela-worktree/.vela/tasks/**", action: "allow" });
    expect(rules).toContainEqual({ permission: "edit", pattern: "*", action: "deny" });
    expect(rules).toContainEqual({ permission: "write", pattern: "*", action: "deny" });
    expect(rules).not.toContainEqual({ permission: "external_directory", pattern: "*", action: "allow" });
  });

  it("updates an existing primary session to execution permissions before sending execution prompts", async () => {
    const calls: Array<{ url: string; method: string; body?: unknown }> = [];
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const request = new Request(url, init);
      const text = request.method === "GET" || request.method === "HEAD" ? "" : await request.text();
      calls.push({
        url: request.url,
        method: request.method,
        body: text ? JSON.parse(text) : undefined
      });
      return request.url.includes("/session/ses_bound/prompt_async")
        ? new Response(null, { status: 204 })
        : jsonResponse({ id: "ses_bound" });
    });
    const client = createOpenCodeHttpClient({
      baseUrl: "http://127.0.0.1:4096/",
      worktreePath: "/tmp/vela-worktree",
      fetch,
      sdkFactory: false
    });

    await client.updateSessionPermission("ses_bound", buildStagePermissionRules("execution"));
    await client.promptAsync("ses_bound", { agent: "build", parts: [{ type: "text", text: "Execute" }] });

    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      "PATCH http://127.0.0.1:4096/session/ses_bound?directory=%2Ftmp%2Fvela-worktree",
      "POST http://127.0.0.1:4096/session/ses_bound/prompt_async?directory=%2Ftmp%2Fvela-worktree"
    ]);
    expect(calls[0]?.body).toMatchObject({
      permission: expect.arrayContaining([{ permission: "edit", pattern: "*", action: "allow" }])
    });
  });

  it("routes session and prompt calls through the task worktree directory", async () => {
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("/session") && init?.method === "POST") {
        return jsonResponse({ id: "ses_parent", parentID: null, title: "Task root" });
      }
      if (url.includes("/session/status")) {
        return jsonResponse({ ses_parent: { type: "busy" } });
      }
      return jsonResponse(true);
    });
    const client = createOpenCodeHttpClient({
      baseUrl: "http://127.0.0.1:4096",
      worktreePath: "/tmp/vela-worktree",
      fetch,
      sdkFactory: false
    });

    const session = await client.createSession({ title: "Task root" });
    await client.promptAsync(session.id, {
      agent: "build",
      parts: [{ type: "text", text: "Execute from the approved contract." }]
    });
    const status = await client.getSessionStatus();

    expect(fetch.mock.calls[0]?.[0]).toBe("http://127.0.0.1:4096/session?directory=%2Ftmp%2Fvela-worktree");
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({ title: "Task root" });
    expect(fetch.mock.calls[1]?.[0]).toBe(
      "http://127.0.0.1:4096/session/ses_parent/prompt_async?directory=%2Ftmp%2Fvela-worktree"
    );
    expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toEqual({
      agent: "build",
      parts: [{ type: "text", text: "Execute from the approved contract." }]
    });
    expect(fetch.mock.calls[2]?.[0]).toBe("http://127.0.0.1:4096/session/status?directory=%2Ftmp%2Fvela-worktree");
    expect(status).toEqual({ ses_parent: { type: "busy" } });
  });

  it("uses OpenCode v2 deferred prompt delivery for steering", async () => {
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const requestUrl = String(url);
      if (requestUrl.includes("/api/session/ses_parent/prompt")) {
        return new Response(null, { status: 204 });
      }
      if (requestUrl.includes("/session/ses_parent/prompt_async")) {
        return new Response(null, { status: 204 });
      }
      return jsonResponse(true);
    });
    const client = createOpenCodeHttpClient({
      baseUrl: "http://127.0.0.1:4096/",
      worktreePath: "/tmp/vela-worktree",
      fetch,
      sdkFactory: false
    });

    await client.prompt("ses_parent", { agent: "build", parts: [{ type: "text", text: "先只改 Article" }] }, "deferred");

    expect(fetch.mock.calls[0]?.[0]).toBe(
      "http://127.0.0.1:4096/api/session/ses_parent/prompt?directory=%2Ftmp%2Fvela-worktree"
    );
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({
      prompt: { text: "先只改 Article" },
      delivery: "deferred"
    });
  });

  it("falls back from SDK deferred prompt service-unavailable to prompt_async", async () => {
    const calls: string[] = [];
    const client = createOpenCodeHttpClient({
      baseUrl: "http://127.0.0.1:4096/",
      worktreePath: "/tmp/vela-worktree",
      sdkFactory: () => ({
        async createSession() {
          return { id: "ses_parent" };
        },
        async prompt(sessionId, _input, delivery) {
          calls.push(`prompt:${sessionId}:${delivery}`);
          const error = new Error("OpenCode SDK request failed: {\"_tag\":\"ServiceUnavailableError\",\"message\":\"V2 session prompt is not available yet\",\"service\":\"v2.session.prompt\"}");
          throw error;
        },
        async promptAsync(sessionId, input) {
          calls.push(`prompt_async:${sessionId}:${input.agent}`);
        },
        async getSessionStatus() {
          return {};
        },
        async abort() {
          return true;
        },
        async getDiff() {
          return [];
        },
        async dispose() {
          return true;
        }
      })
    });

    await client.prompt("ses_parent", { agent: "build", parts: [{ type: "text", text: "修订计划" }] }, "deferred");

    expect(calls).toEqual(["prompt:ses_parent:deferred", "prompt_async:ses_parent:build"]);
  });

  it("uses OpenCode v2 immediate prompt delivery without legacy prompt_async fallback", async () => {
    const fetch = vi.fn(async (url: string) => {
      const requestUrl = String(url);
      if (requestUrl.includes("/api/session/ses_parent/prompt")) {
        return new Response(null, { status: 204 });
      }
      if (requestUrl.includes("/session/ses_parent/prompt_async")) {
        throw new Error("immediate delivery must not call prompt_async");
      }
      return jsonResponse(true);
    });
    const client = createOpenCodeHttpClient({
      baseUrl: "http://127.0.0.1:4096/",
      worktreePath: "/tmp/vela-worktree",
      fetch,
      sdkFactory: false
    });

    await client.prompt("ses_parent", { agent: "build", parts: [{ type: "text", text: "立即插入这条消息" }] }, "immediate");

    expect(fetch.mock.calls.map((call) => call[0])).toEqual([
      "http://127.0.0.1:4096/api/session/ses_parent/prompt?directory=%2Ftmp%2Fvela-worktree"
    ]);
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({
      prompt: { text: "立即插入这条消息" },
      delivery: "immediate"
    });
  });

  it("falls back from missing v2 deferred prompt delivery to prompt_async", async () => {
    const fetch = vi.fn(async (url: string) => {
      const requestUrl = String(url);
      if (requestUrl.includes("/api/session/ses_parent/prompt")) {
        return new Response("not found", { status: 404 });
      }
      if (requestUrl.includes("/session/ses_parent/prompt_async")) {
        return new Response(null, { status: 204 });
      }
      return jsonResponse(true);
    });
    const client = createOpenCodeHttpClient({
      baseUrl: "http://127.0.0.1:4096/",
      worktreePath: "/tmp/vela-worktree",
      fetch,
      sdkFactory: false
    });

    await client.prompt("ses_parent", { agent: "build", parts: [{ type: "text", text: "兼容旧 server" }] }, "deferred");

    expect(fetch.mock.calls.map((call) => call[0])).toEqual([
      "http://127.0.0.1:4096/api/session/ses_parent/prompt?directory=%2Ftmp%2Fvela-worktree",
      "http://127.0.0.1:4096/session/ses_parent/prompt_async?directory=%2Ftmp%2Fvela-worktree"
    ]);
  });

  it("bridges permission/question list and reply endpoints, abort, diff, and dispose endpoints", async () => {
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/permission?") && init?.method === "GET") {
        return jsonResponse([{ id: "perm_1", sessionID: "ses_1", permission: "bash", patterns: ["git push"], metadata: {}, always: [] }]);
      }
      if (String(url).includes("/question?") && init?.method === "GET") {
        return jsonResponse([{ id: "que_1", sessionID: "ses_1", questions: [{ header: "Scope", question: "Which route?", options: [] }] }]);
      }
      if (url.includes("/diff")) {
        return jsonResponse([{ path: "README.md", hunks: [] }]);
      }
      return jsonResponse(true);
    });
    const client = createOpenCodeHttpClient({
      baseUrl: "http://127.0.0.1:4096/",
      worktreePath: "/tmp/vela-worktree",
      fetch,
      sdkFactory: false
    });

    const permissions = await client.listPermissions();
    const questions = await client.listQuestions();
    await client.respondPermission("ses_1", "perm_1", { reply: "once" });
    await client.respondQuestion("ses_1", "que_1", [["Article", "custom scope"]]);
    await client.abort("ses_1");
    const diff = await client.getDiff("ses_1");
    await client.dispose();

    expect(fetch.mock.calls.map((call) => call[0])).toEqual([
      "http://127.0.0.1:4096/permission?directory=%2Ftmp%2Fvela-worktree",
      "http://127.0.0.1:4096/question?directory=%2Ftmp%2Fvela-worktree",
      "http://127.0.0.1:4096/permission/perm_1/reply?directory=%2Ftmp%2Fvela-worktree",
      "http://127.0.0.1:4096/question/que_1/reply?directory=%2Ftmp%2Fvela-worktree",
      "http://127.0.0.1:4096/session/ses_1/abort?directory=%2Ftmp%2Fvela-worktree",
      "http://127.0.0.1:4096/session/ses_1/diff?directory=%2Ftmp%2Fvela-worktree",
      "http://127.0.0.1:4096/instance/dispose?directory=%2Ftmp%2Fvela-worktree"
    ]);
    expect(permissions).toEqual([{ id: "perm_1", sessionID: "ses_1", permission: "bash", patterns: ["git push"], metadata: {}, always: [] }]);
    expect(questions).toEqual([{ id: "que_1", sessionID: "ses_1", questions: [{ header: "Scope", question: "Which route?", options: [] }] }]);
    expect(JSON.parse(String(fetch.mock.calls[2]?.[1]?.body))).toEqual({ reply: "once" });
    expect(JSON.parse(String(fetch.mock.calls[3]?.[1]?.body))).toEqual({ answers: [["Article", "custom scope"]] });
    expect(diff).toEqual([{ path: "README.md", hunks: [] }]);
  });

  it("translates OpenCode permission events into Vela execution events", () => {
    expect(
      translateOpenCodeEvent({
        directory: "/tmp/worktree",
        payload: {
          type: "permission.asked",
          properties: {
            id: "perm_1",
            sessionID: "ses_1",
            permission: "bash",
            patterns: ["git push"],
            always: ["git push *"],
            metadata: { command: "git push" }
          }
        }
      })
    ).toEqual({
      type: "permission_requested",
      sessionId: "ses_1",
      permissionId: "perm_1",
      permission: "bash",
      patterns: ["git push"],
      always: ["git push *"],
      metadata: { command: "git push" }
    });
  });

  it("translates OpenCode tool, question, and session status events into Vela runtime events", () => {
    expect(
      translateOpenCodeEvent({
        directory: "/tmp/worktree",
        payload: {
          type: "message.part.updated",
          properties: {
            part: {
              id: "prt_1",
              sessionID: "ses_1",
              messageID: "msg_1",
              type: "tool",
              tool: "bash",
              callID: "call_1",
              state: {
                status: "completed",
                input: { command: "pnpm test" },
                title: "pnpm test"
              }
            }
          }
        }
      })
    ).toEqual({
      type: "runtime_event",
      eventType: "runtime.tool.completed",
      sessionId: "ses_1",
      payload: {
        opencodeEventType: "message.part.updated",
        toolCallId: "call_1",
        tool: "bash",
        title: "pnpm test",
        command: "pnpm test",
        input: { command: "pnpm test" },
        status: "completed"
      }
    });

    expect(
      translateOpenCodeEvent({
        directory: "/tmp/worktree",
        payload: {
          type: "question.asked",
          properties: {
            id: "que_1",
            sessionID: "ses_1",
            questions: [
              {
                header: "Scope",
                question: "Which route should be updated?",
                options: [{ label: "Auth", description: "Authentication route" }],
                multiple: true,
                custom: true
              }
            ],
            tool: { callID: "call_question_1" }
          }
        }
      })
    ).toEqual({
      type: "question_requested",
      sessionId: "ses_1",
      questionId: "que_1",
      questions: [
        {
          header: "Scope",
          question: "Which route should be updated?",
          options: [{ label: "Auth", description: "Authentication route" }],
          multiple: true,
          custom: true
        }
      ],
      tool: { callID: "call_question_1" }
    });

    expect(
      translateOpenCodeEvent({
        directory: "/tmp/worktree",
        payload: {
          type: "message.part.updated",
          properties: {
            part: {
              id: "prt_text_1",
              sessionID: "ses_1",
              messageID: "msg_1",
              type: "text",
              text: "I am going to inspect the Article route."
            }
          }
        }
      })
    ).toEqual({
      type: "runtime_event",
      eventType: "transcript.assistant",
      sessionId: "ses_1",
      payload: {
        opencodeEventType: "message.part.updated",
        message: "I am going to inspect the Article route.",
        partType: "text"
      }
    });

    expect(
      translateOpenCodeEvent({
        directory: "/tmp/worktree",
        payload: {
          type: "message.part.updated",
          properties: {
            part: {
              id: "prt_thinking_1",
              sessionID: "ses_1",
              messageID: "msg_1",
              type: "thinking",
              text: "Need to find the source component first."
            }
          }
        }
      })
    ).toEqual({
      type: "runtime_event",
      eventType: "transcript.thinking",
      sessionId: "ses_1",
      payload: {
        opencodeEventType: "message.part.updated",
        message: "Need to find the source component first.",
        partType: "thinking"
      }
    });

    expect(
      translateOpenCodeEvent({
        directory: "/tmp/worktree",
        payload: {
          type: "session.status",
          properties: {
            sessionID: "ses_1",
            status: { type: "idle" }
          }
        }
      })
    ).toEqual({
      type: "runtime_event",
      eventType: "runtime.session.status",
      sessionId: "ses_1",
      payload: {
        status: "idle"
      }
    });
  });

  it("translates real OpenCode session.next tool events into visible runtime tool events", () => {
    expect(
      translateOpenCodeEvent({
        directory: "/tmp/worktree",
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
      })
    ).toEqual({
      type: "runtime_event",
      eventType: "runtime.tool.called",
      sessionId: "ses_1",
      payload: {
        opencodeEventType: "session.next.tool.called",
        toolCallId: "call_read_1",
        tool: "read",
        title: "frontend/src/routes/Article/Article.jsx",
        filePath: "frontend/src/routes/Article/Article.jsx",
        input: { filePath: "frontend/src/routes/Article/Article.jsx" },
        provider: "local",
        status: "running"
      }
    });

    expect(
      translateOpenCodeEvent({
        directory: "/tmp/worktree",
        payload: {
          type: "session.next.tool.success",
          properties: {
            sessionID: "ses_1",
            callID: "call_bash_1",
            name: "bash",
            input: { command: "pnpm test" },
            structured: { exitCode: 0 },
            content: [{ type: "text", text: "passed" }],
            provider: "local",
            timestamp: 1779610000001
          }
        }
      })
    ).toEqual({
      type: "runtime_event",
      eventType: "runtime.tool.completed",
      sessionId: "ses_1",
      payload: {
        opencodeEventType: "session.next.tool.success",
        toolCallId: "call_bash_1",
        tool: "bash",
        title: "pnpm test",
        command: "pnpm test",
        input: { command: "pnpm test" },
        structured: { exitCode: 0 },
        content: [{ type: "text", text: "passed" }],
        provider: "local",
        status: "completed"
      }
    });
  });

  it("subscribes to OpenCode SSE events through the task worktree directory", async () => {
    const body = new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        controller.enqueue(
          encoder.encode(
            [
              "event: message",
              'data: {"type":"server.connected","properties":{}}',
              "",
              "event: message",
              'data: {"type":"session.status","properties":{"sessionID":"ses_1","status":{"type":"idle"}}}',
              "",
              ""
            ].join("\n")
          )
        );
        controller.close();
      }
    });
    const fetch = vi.fn(async () => new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }));

    const events: unknown[] = [];
    for await (const event of subscribeOpenCodeEvents({
      baseUrl: "http://127.0.0.1:4096/",
      worktreePath: "/tmp/vela-worktree",
      fetch
    })) {
      events.push(event);
    }

    expect(fetch.mock.calls[0]?.[0]).toBe("http://127.0.0.1:4096/event?directory=%2Ftmp%2Fvela-worktree");
    expect(events).toEqual([
      { directory: "/tmp/vela-worktree", payload: { type: "server.connected", properties: {} } },
      { directory: "/tmp/vela-worktree", payload: { type: "session.status", properties: { sessionID: "ses_1", status: { type: "idle" } } } }
    ]);
  });

  it("derives read-only and execution permission overlays", () => {
    expect(buildStagePermissionRules("context")).toContainEqual({ permission: "edit", pattern: "*", action: "deny" });
    expect(buildStagePermissionRules("task")).toEqual(
      expect.arrayContaining([
        { permission: "read", pattern: "*", action: "allow" },
        { permission: "question", pattern: "*", action: "allow" },
        { permission: "edit", pattern: "*", action: "deny" },
        { permission: "write", pattern: "*", action: "deny" },
        { permission: "edit", pattern: ".vela/tasks/**", action: "allow" },
        { permission: "write", pattern: ".vela/tasks/**", action: "allow" },
        { permission: "bash", pattern: "*", action: "deny" }
      ])
    );
    expect(buildStagePermissionRules("task")).not.toContainEqual({ permission: "edit", pattern: "*", action: "allow" });
    expect(buildStagePermissionRules("task")).not.toContainEqual({ permission: "write", pattern: "*", action: "allow" });
    expect(buildStagePermissionRules("execution")).toEqual(
      expect.arrayContaining([
        { permission: "edit", pattern: "*", action: "allow" },
        { permission: "bash", pattern: "npm install*", action: "deny" },
        { permission: "bash", pattern: "pnpm add *", action: "deny" },
        { permission: "bash", pattern: "git push*", action: "ask" },
        { permission: "external_directory", pattern: "*", action: "deny" }
      ])
    );
  });

  it("exposes named permission profiles without leaking mutable rule arrays", () => {
    expect(Object.keys(openCodePermissionProfiles).sort()).toEqual(["context", "execution", "task"]);
    expect(openCodePermissionProfiles.context.intent).toContain("without editing files");
    expect(openCodePermissionProfiles.task.intent).toContain("one OpenCode primary session");
    expect(openCodePermissionProfiles.execution.intent).toContain("ask before risky shell operations");
    expect(Object.isFrozen(openCodePermissionProfiles.execution.rules)).toBe(true);
    expect(openCodePermissionProfiles.execution.rules).toEqual(
      expect.arrayContaining([
        { permission: "bash", pattern: "npm install*", action: "deny" },
        { permission: "bash", pattern: "pnpm add *", action: "deny" },
        { permission: "bash", pattern: "git push*", action: "ask" },
        { permission: "bash", pattern: "rm *", action: "ask" }
      ])
    );

    const rules = buildStagePermissionRules("execution");
    rules.push({ permission: "bash", pattern: "curl *", action: "allow" });

    expect(buildStagePermissionRules("execution")).not.toContainEqual({ permission: "bash", pattern: "curl *", action: "allow" });
  });

  it("builds a same-session Vela execution prompt packet", () => {
    const dsl: RequirementDsl = {
      schemaVersion: "vela.dsl.v1",
      intent: "frontend.display_derived_field",
      entity: "Article",
      layers: ["frontend"],
      surfaces: [{ kind: "article_detail", route: "/article/:slug", componentHint: "Article" }],
      fields: [{ name: "wordCount", source: "derived:Article.body" }],
      constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
      acceptanceCriteria: ["正文下方展示字数"],
      verify: { commands: [{ command: "npm run test", required: true }] }
    };
    const executionContract: ExecutionContract = {
      schemaVersion: "vela.execution.v1",
      taskId: "task-1",
      worktreePath: ".vela/worktrees/task-1",
      runtime: {
        kind: "opencode",
        bindingId: "runtime-1",
        worktreeId: "worktree-1",
        executionRunId: "execution-1",
        primarySessionRef: { provider: "opencode", rawId: "ses_primary", serverUrl: "http://127.0.0.1:4097" }
      },
      runtimePolicy: {
        permissionMode: "accept_edits_with_escalation",
        subagentPolicy: "disabled",
        eventScope: "primary_session"
      },
      sourceArtifactVersions: {
        requirement: { id: "artifact-requirement", version: 1 },
        dsl: { id: "artifact-dsl", version: 1 },
        contextManifest: { id: "artifact-context", version: 1 },
        plan: { id: "artifact-plan", version: 1 }
      },
      skillContract: { id: "frontend-display-derived-field", hash: "sha256:skill-contract" },
      requirementArtifactId: "artifact-requirement",
      dslArtifactId: "artifact-dsl",
      contextManifestArtifactId: "artifact-context",
      planArtifactId: "artifact-plan",
      executionPolicy: {
        source: "accepted_plan",
        plannedFiles: [
          {
            path: "frontend/src/routes/Article/Article.jsx",
            operation: "modify",
            reason: "Selected by accepted plan."
          }
        ],
        safetyDenyGlobs: [".git/**", "node_modules/**", "**/pnpm-lock.yaml"],
        requiresPlanRevisionWhen: ["touch_outside_planned_files"],
        maxUnplannedTestFiles: 2
      },
      skillPolicy: {
        source: "accepted_plan",
        plannedFiles: [
          {
            path: "frontend/src/routes/Article/Article.jsx",
            operation: "modify",
            reason: "Selected by accepted plan."
          }
        ],
        safetyDenyGlobs: [".git/**", "node_modules/**", "**/pnpm-lock.yaml"],
        requiresPlanRevisionWhen: ["touch_outside_planned_files"],
        maxUnplannedTestFiles: 2
      },
      instructions: "Implement only the approved plan."
    };

    const prompt = buildVelaExecutionPrompt({
      taskId: "task-1",
      executionContract,
      contextManifest: null,
      deliveryPlan: {
        schemaVersion: "vela.plan.v1",
        goal: "在文章详情页展示字数统计",
        files: ["frontend/src/routes/Article/Article.jsx"],
        steps: ["展示字数统计", "新增行为测试"],
        outOfScope: [],
        verifyCommands: [{ command: "npm run test", required: true }],
        risks: []
      },
      dsl
    });

    expect(prompt.agent).toBe("build");
    expect(prompt.system).toContain("Communicate with the user in Chinese by default");
    expect(prompt.parts).toHaveLength(1);
    expect(prompt.parts[0]).toMatchObject({ type: "text" });
    expect(prompt.parts[0]?.text).toContain("请用中文与用户沟通");
    expect(prompt.parts[0]?.text).toContain("Task: task-1");
    expect(prompt.parts[0]?.text).not.toContain("Execution contract:");
    expect(prompt.parts[0]?.text).not.toContain("Context manifest:");
    expect(prompt.parts[0]?.text).not.toContain("DSL:");
    expect(prompt.parts[0]?.text).toContain("Accepted plan goal:");
    expect(prompt.parts[0]?.text).toContain("Task understanding and matched methodology are advisory context");
    expect(prompt.parts[0]?.text).toContain("Run the relevant local tests");
    expect(prompt.parts[0]?.text).toContain("Implement only the approved plan.");
    expect(prompt.parts[0]?.text).not.toContain("For the article word-count task");
    expect(prompt.parts[0]?.text).not.toContain("estimated reading time");
  });

  it("builds a single-agent task workflow prompt for the bound primary OpenCode session", () => {
    const prompt = buildVelaPlanningPrompt({
      taskId: "task-1",
      requirement: "全量审查这个作业"
    });

    expect(prompt.agent).toBe("build");
    expect(prompt.system).toContain("single primary task runtime");
    expect(prompt.system).toContain("<vela-task-workflow>");
    expect(prompt.system).toContain("单 agent 任务工作流");
    expect(prompt.system).toContain(".vela/tasks/task-1/plan.md");
    expect(prompt.system).not.toContain("notepad.md");
    expect(prompt.system).not.toContain("evidence.md");
    expect(prompt.system).toContain("使用 OpenCode 原生工具探索当前仓库");
    expect(prompt.system).toContain("当前只处于规划阶段");
    expect(prompt.system).toContain("严禁修改产品源码");
    expect(prompt.system).toContain("只允许读取仓库、提出 OpenCode Question、以及写入 .vela/tasks/**");
    expect(prompt.system).toContain("必须使用相对路径 `.vela/tasks/task-1/plan.md`");
    expect(prompt.system).toContain("不要写入 Vela 项目根目录");
    expect(prompt.system).toContain("写完 plan 后停止，等待用户确认");
    expect(prompt.system).toContain("<!-- vela:plan-ready -->");
    expect(prompt.system).toContain("OpenCode 原生 Question");
    expect(prompt.system).toContain("不要把未确认假设写成可执行计划");
    expect(prompt.system).toContain("RED -> GREEN -> SURFACE");
    expect(prompt.system).toContain("不能只用语法检查、lint 或 build 替代需求级测试");
    expect(prompt.system).toContain("新增或更新覆盖用户需求的行为测试");
    expect(prompt.parts).toHaveLength(1);
    expect(prompt.parts[0]).toMatchObject({ type: "text" });
    expect(prompt.parts[0]?.text).not.toContain("<vela-task-workflow>");
    expect(prompt.parts[0]?.text).not.toContain("单 agent 任务工作流");
    expect(prompt.parts[0]?.text).not.toContain(".vela/tasks/task-1/plan.md");
    expect(prompt.parts[0]?.text).not.toContain("context.md");
    expect(prompt.parts[0]?.text).not.toContain("questions.md");
    expect(prompt.parts[0]?.text).not.toContain("严禁修改产品源码");
    expect(prompt.parts[0]?.text).toBe("全量审查这个作业");
  });

  it("builds a safe task-scoped artifact workspace path", () => {
    expect(buildVelaArtifactWorkspace("task-1")).toEqual({
      root: ".vela/tasks/task-1",
      files: {
        plan: ".vela/tasks/task-1/plan.md"
      }
    });
    expect(buildVelaArtifactWorkspace("../bad task")).toMatchObject({ root: ".vela/tasks/bad-task" });
  });

  it("resolves execution to the bound primary session unless the binding is pending", async () => {
    const createSession = vi.fn(async () => ({ id: "ses_created" }));

    expect(isPendingOpenCodeSessionRef({ provider: "opencode", rawId: "pending-task-1" })).toBe(true);
    expect(isPendingOpenCodeSessionRef({ provider: "opencode", rawId: "placeholder-task-1" })).toBe(true);
    expect(isPendingOpenCodeSessionRef({ provider: "opencode", rawId: "ses_existing" })).toBe(false);

    await expect(
      resolveOpenCodeExecutionSession({
        primarySessionRef: { provider: "opencode", rawId: "ses_existing", serverUrl: "http://opencode.test" },
        serverUrl: "http://fallback.test",
        createSession
      })
    ).resolves.toEqual({
      session: { id: "ses_existing" },
      primarySessionRef: { provider: "opencode", rawId: "ses_existing", serverUrl: "http://opencode.test" },
      source: "bound_primary"
    });
    expect(createSession).not.toHaveBeenCalled();

    await expect(
      resolveOpenCodeExecutionSession({
        primarySessionRef: { provider: "opencode", rawId: "pending-task-1" },
        serverUrl: "http://fallback.test",
        createSession
      })
    ).resolves.toEqual({
      session: { id: "ses_created" },
      primarySessionRef: { provider: "opencode", rawId: "ses_created", serverUrl: "http://fallback.test" },
      source: "created_from_pending"
    });
    expect(createSession).toHaveBeenCalledTimes(1);
  });

  it("spawns and closes a task-scoped opencode server process", async () => {
    const abort = vi.fn();
    const spawn = vi.fn(() => ({ pid: 1234, kill: abort }));

    const server = createTaskScopedOpenCodeServer({
      opencodeBin: "opencode",
      hostname: "127.0.0.1",
      port: 4097,
      worktreePath: "/tmp/vela-worktree",
      spawn
    });
    await server.close();

    expect(spawn).toHaveBeenCalledWith("opencode", ["serve", "--hostname", "127.0.0.1", "--port", "4097"], {
      cwd: "/tmp/vela-worktree",
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"]
    });
    expect(abort).toHaveBeenCalledWith("SIGTERM");
  });
});

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status: 200
  });
}
