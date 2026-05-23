import { describe, expect, it, vi } from "vitest";
import {
  buildStagePermissionRules,
  createOpenCodeHttpClient,
  createTaskScopedOpenCodeServer,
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
