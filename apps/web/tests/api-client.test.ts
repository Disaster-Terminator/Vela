import { describe, expect, it } from "vitest";
import { createVelaApiClient, isTaskNotFoundError, VelaApiError, type FetchLike } from "../src/apiClient.js";

describe("Vela API client", () => {
  it("creates tasks through the Vela API and leaves navigation to the app shell", async () => {
    const calls: Array<{ input: string; init?: RequestInit }> = [];
    const client = createVelaApiClient(
      jsonFetch(calls, {
        task: {
          id: "task-1",
          title: "文章详情页新增字数统计",
          stage: "created",
          createdAt: "2026-05-31T00:00:00.000Z",
          updatedAt: "2026-05-31T00:00:00.000Z",
          archivedAt: null
        }
      })
    );

    const response = await client.createTask("文章详情页新增字数统计");

    expect(response.task.id).toBe("task-1");
    expect(response.task.title).toBe("文章详情页新增字数统计");
    expect(calls[0].input).toBe("/api/tasks");
    expect(calls[0].init?.method).toBe("POST");
    expect(calls[0].init?.body).toBe(JSON.stringify({ requirement: "文章详情页新增字数统计", requireRuntime: true }));
  });

  it("loads runtime status so the web shell can avoid creating dead runtime-less tasks", async () => {
    const calls: Array<{ input: string; init?: RequestInit }> = [];
    const client = createVelaApiClient(jsonFetch(calls, { mode: "full_runtime", missing: [] }));

    const response = await client.getRuntimeStatus();

    expect(response.mode).toBe("full_runtime");
    expect(calls[0].input).toBe("/api/runtime/status");
    expect(calls[0].init?.method).toBe("GET");
  });

  it("loads the protected task shell target instead of constructing OpenCode URLs in the web app", async () => {
    const calls: Array<{ input: string; init?: RequestInit }> = [];
    const client = createVelaApiClient(
      jsonFetch(calls, {
        schemaVersion: "vela.task_shell_target.v1",
        taskId: "task/1",
        mode: "opencode_app",
        href: "/api/tasks/task%2F1/shell-open",
        runtimeStatus: "executing",
        sessionBound: true
      })
    );

    const target = await client.getTaskShellTarget("task/1");

    expect(target.mode).toBe("opencode_app");
    expect(target.href).toBe("/api/tasks/task%2F1/shell-open");
    expect(calls[0].input).toBe("/api/tasks/task%2F1/shell-target");
    expect(calls[0].init?.method).toBe("GET");
    expect(JSON.stringify(target)).not.toContain("ses_");
  });

  it("loads recent tasks from Vela API", async () => {
    const calls: Array<{ input: string; init?: RequestInit }> = [];
    const client = createVelaApiClient(jsonFetch(calls, { tasks: [{ id: "task-1", title: "Add word count", stage: "created" }], total: 12 }));

    const response = await client.listTasks();

    expect(response.tasks[0].title).toBe("Add word count");
    expect(response.total).toBe(12);
    expect(calls[0].input).toBe("/api/tasks?view=active");
    expect(calls[0].init?.method).toBe("GET");
  });

  it("passes keyword search through the task list endpoint", async () => {
    const calls: Array<{ input: string; init?: RequestInit }> = [];
    const client = createVelaApiClient(jsonFetch(calls, { tasks: [], total: 0 }));

    await client.listTasks("active", "draft article");

    expect(calls[0].input).toBe("/api/tasks?view=active&search=draft%20article");
    expect(calls[0].init?.method).toBe("GET");
  });

  it("loads archived tasks and posts archive actions through Vela API", async () => {
    const calls: Array<{ input: string; init?: RequestInit }> = [];
    const client = createVelaApiClient(jsonFetch(calls, { tasks: [{ id: "task-1", title: "Add word count", stage: "pr_created", archivedAt: "now" }] }));

    await client.listTasks("archived");
    await client.archiveTask("task-1");
    await client.unarchiveTask("task-1");
    await client.deleteTask("task-1");
    await client.deleteArchivedTasks();

    expect(calls.map((call) => `${call.init?.method} ${call.input}`)).toEqual([
      "GET /api/tasks?view=archived",
      "POST /api/tasks/task-1/archive",
      "POST /api/tasks/task-1/unarchive",
      "DELETE /api/tasks/task-1",
      "DELETE /api/tasks/archived"
    ]);
  });

  it("maps task page controls to Vela endpoints instead of raw OpenCode endpoints", async () => {
    const calls: Array<{ input: string; init?: RequestInit }> = [];
    const client = createVelaApiClient(jsonFetch(calls, { accepted: true }));

    await client.sendMessage("task/1", "保留正文下方位置");
    await client.submitClarification("task/1", "正文下方即可");
    await client.postAction("/api/tasks/task-1/abort");

    expect(calls.map((call) => call.input)).toEqual([
      "/api/tasks/task%2F1/messages",
      "/api/tasks/task%2F1/clarifications",
      "/api/tasks/task-1/abort"
    ]);
    expect(calls[1].init?.body).toBe(JSON.stringify({ answers: [{ slot: "followup", value: "正文下方即可" }] }));
    expect(JSON.stringify(calls)).not.toContain("opencode");
  });

  it("preserves task-not-found API semantics for route recovery", async () => {
    const client = createVelaApiClient(async () => {
      return new Response(JSON.stringify({ error: "task not found", code: "TASK_NOT_FOUND", redirectTo: "/" }), {
        status: 404,
        headers: { "content-type": "application/json" }
      });
    });

    await expect(client.getSnapshot("missing")).rejects.toMatchObject({
      name: "VelaApiError",
      status: 404
    });

    try {
      await client.getSnapshot("missing");
    } catch (error) {
      expect(error).toBeInstanceOf(VelaApiError);
      expect(isTaskNotFoundError(error)).toBe(true);
    }
  });
});

function jsonFetch(calls: Array<{ input: string; init?: RequestInit }>, body: unknown): FetchLike {
  return async (input, init) => {
    calls.push({ input, init });
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };
}
