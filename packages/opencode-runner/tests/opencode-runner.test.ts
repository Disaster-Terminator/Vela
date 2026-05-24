import { describe, expect, it, vi } from "vitest";
import {
  buildStagePermissionRules,
  createOpenCodeHttpClient,
  createTaskScopedOpenCodeServer,
  subscribeOpenCodeEvents,
  translateOpenCodeEvent
} from "../src/index.js";

describe("OpenCode runner adapter", () => {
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
      fetch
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

  it("bridges permission replies, abort, diff, and dispose endpoints", async () => {
    const fetch = vi.fn(async (url: string) => {
      if (url.includes("/diff")) {
        return jsonResponse([{ path: "README.md", hunks: [] }]);
      }
      return jsonResponse(true);
    });
    const client = createOpenCodeHttpClient({
      baseUrl: "http://127.0.0.1:4096/",
      worktreePath: "/tmp/vela-worktree",
      fetch
    });

    await client.respondPermission("ses_1", "perm_1", "once");
    await client.abort("ses_1");
    const diff = await client.getDiff("ses_1");
    await client.dispose();

    expect(fetch.mock.calls.map((call) => call[0])).toEqual([
      "http://127.0.0.1:4096/permission/perm_1/reply?directory=%2Ftmp%2Fvela-worktree",
      "http://127.0.0.1:4096/session/ses_1/abort?directory=%2Ftmp%2Fvela-worktree",
      "http://127.0.0.1:4096/session/ses_1/diff?directory=%2Ftmp%2Fvela-worktree",
      "http://127.0.0.1:4096/instance/dispose?directory=%2Ftmp%2Fvela-worktree"
    ]);
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({ reply: "once" });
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
            id: "q_1",
            sessionID: "ses_1",
            message: "Which route should be updated?"
          }
        }
      })
    ).toEqual({
      type: "runtime_event",
      eventType: "runtime.question.requested",
      sessionId: "ses_1",
      payload: {
        questionId: "q_1",
        message: "Which route should be updated?"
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
    expect(buildStagePermissionRules("planning")).toContainEqual({ permission: "bash", pattern: "*", action: "deny" });
    expect(buildStagePermissionRules("execution")).toEqual(
      expect.arrayContaining([
        { permission: "edit", pattern: "*", action: "allow" },
        { permission: "bash", pattern: "git push*", action: "ask" },
        { permission: "external_directory", pattern: "*", action: "deny" }
      ])
    );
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
