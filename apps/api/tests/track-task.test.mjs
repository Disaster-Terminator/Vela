import { describe, expect, it } from "vitest";
import { buildTaskReport, loadTaskInspection, parseArgs, resolveApiBaseUrl, selectTask } from "../scripts/track-task.mjs";

describe("track-task operator helper", () => {
  it("resolves the API base URL from CLI, env, or local dev defaults", () => {
    expect(resolveApiBaseUrl(["--api", "http://127.0.0.1:9999"], {})).toBe("http://127.0.0.1:9999");
    expect(resolveApiBaseUrl([], { VELA_API_BASE_URL: "http://vela.local/" })).toBe("http://vela.local");
    expect(resolveApiBaseUrl([], { VELA_API_HOST: "0.0.0.0", VELA_API_PORT: "7777" })).toBe("http://0.0.0.0:7777");
    expect(resolveApiBaseUrl([], {})).toBe("http://127.0.0.1:8787");
  });

  it("selects an explicit task id before falling back to the most recently updated task", () => {
    const tasks = [
      { id: "old", updatedAt: "2026-05-20T00:00:00.000Z" },
      { id: "new", updatedAt: "2026-05-25T00:00:00.000Z" }
    ];

    expect(selectTask(tasks, "old")?.id).toBe("old");
    expect(selectTask(tasks)?.id).toBe("new");
    expect(selectTask(tasks, "missing")).toBeNull();
  });

  it("recognizes latest and json CLI flags explicitly", () => {
    expect(parseArgs(["--latest", "--json"])).toMatchObject({ latest: true, json: true, taskId: undefined });
    expect(parseArgs(["--task", "task-1", "--latest"])).toMatchObject({ latest: true, taskId: "task-1" });
  });

  it("builds an audit report with status, unresolved questions, permissions, log tail, and diff summary", () => {
    const report = buildTaskReport({
      task: {
        id: "task-1",
        title: "Fix bug",
        stage: "waiting_permission",
        updatedAt: "2026-05-25T08:00:00.000Z"
      },
      snapshot: {
        task: {
          id: "task-1",
          title: "Fix bug",
          stage: "waiting_permission",
          updatedAt: "2026-05-25T08:00:00.000Z"
        },
        runtime: { status: "running", worktree: { branch: "vela/task-1" } },
        controls: { canStop: true, canRun: false },
        transcript: [
          {
            id: "q1",
            role: "system",
            text: "Need clarification",
            question: {
              questionId: "question-public-1",
              questions: [
                {
                  header: "Scope",
                  question: "Which area should change?",
                  options: [{ label: "Frontend" }, { label: "Backend" }],
                  multiple: true
                }
              ]
            }
          }
        ],
        artifacts: [{ id: "artifact-1", kind: "change_artifact", status: "current" }],
        permissions: [{ id: "permission-1", title: "Run test", patterns: ["pnpm test"] }],
        diff: { files: ["src/app.ts"], unifiedDiff: "+changed" },
        logs: { lines: ["one", "two", "three"] },
        verify: { status: "pending", commands: [] },
        pr: { status: "not_ready", url: null }
      },
      events: {
        events: [
          { id: "e1", type: "message_received", stage: "clarifying", createdAt: "2026-05-25T07:59:00.000Z" },
          {
            id: "e2",
            type: "runtime_event",
            stage: "clarifying",
            createdAt: "2026-05-25T07:59:30.000Z",
            payload: { subtype: "runtime.planning_prompt_dispatching", message: "Dispatching the Vela planning prompt to OpenCode." }
          },
          {
            id: "e3",
            type: "error",
            stage: "failed",
            createdAt: "2026-05-25T08:00:00.000Z",
            payload: { code: "opencode_planning_start_timeout", message: "OpenCode planning start did not finish within 5ms." }
          }
        ]
      },
      logs: { text: "one\ntwo\nthree" },
      permissions: { permissions: [{ id: "permission-1", title: "Run test", patterns: ["pnpm test"] }] },
      diff: { files: ["src/app.ts"], unifiedDiff: "+changed" }
    });

    expect(report).toContain("task-1");
    expect(report).toContain("stage: waiting_permission");
    expect(report).toContain("runtime: running");
    expect(report).toContain("runtime binding: ready");
    expect(report).toContain("worktree branch: vela/task-1");
    expect(report).toContain("question-public-1");
    expect(report).toContain("Which area should change?");
    expect(report).toContain("permission-1");
    expect(report).toContain("src/app.ts");
    expect(report).toContain("runtime.planning_prompt_dispatching: Dispatching the Vela planning prompt to OpenCode.");
    expect(report).toContain("opencode_planning_start_timeout: OpenCode planning start did not finish within 5ms.");
    expect(report).toContain("two");
    expect(report).toContain("three");
  });

  it("calls out tasks that have no runtime binding", () => {
    const report = buildTaskReport({
      task: {
        id: "task-1",
        title: "Fix bug",
        stage: "clarifying",
        updatedAt: "2026-05-25T08:00:00.000Z"
      },
      snapshot: {
        task: {
          id: "task-1",
          title: "Fix bug",
          stage: "clarifying",
          updatedAt: "2026-05-25T08:00:00.000Z"
        },
        runtime: null,
        controls: { canStop: false, canRun: false },
        transcript: [],
        artifacts: [],
        permissions: [],
        diff: { files: [], unifiedDiff: "" },
        logs: { lines: [] }
      }
    });

    expect(report).toContain("runtime: none");
    expect(report).toContain("runtime binding: missing");
    expect(report).toContain("This task cannot continue through OpenCode runtime controls");
  });

  it("loads the latest task inspection from real API-shaped responses including questions", async () => {
    const fetches = [];
    const fetchImpl = async (url) => {
      fetches.push(String(url));
      const path = new URL(String(url)).pathname + new URL(String(url)).search;
      if (path === "/api/tasks?view=active") {
        return jsonResponse({
          tasks: [
            { id: "older", title: "Older", updatedAt: "2026-05-24T00:00:00.000Z" },
            { id: "task-1", title: "Latest", updatedAt: "2026-05-25T00:00:00.000Z" }
          ]
        });
      }
      if (path === "/api/tasks/task-1/snapshot") {
        return jsonResponse({
          task: { id: "task-1", title: "Latest", stage: "waiting_question", updatedAt: "2026-05-25T00:00:00.000Z" },
          transcript: [
            {
              id: "q1",
              role: "system",
              text: "OpenCode asked",
              question: {
                questionId: "question-public-1",
                questions: [{ header: "Scope", question: "Pick scope", options: [{ label: "A" }], multiple: false }]
              }
            }
          ],
          permissions: [],
          artifacts: [],
          diff: { files: [], unifiedDiff: "" },
          logs: { lines: [] }
        });
      }
      if (path === "/api/tasks/task-1/events") {
        return jsonResponse({ events: [{ type: "message_received", stage: "waiting_question", createdAt: "2026-05-25T00:00:00.000Z" }] });
      }
      if (path === "/api/tasks/task-1/logs") {
        return jsonResponse({ text: "waiting_question message_received" });
      }
      if (path === "/api/tasks/task-1/permissions") {
        return jsonResponse({ permissions: [] });
      }
      if (path === "/api/tasks/task-1/diff") {
        return jsonResponse({ files: [], unifiedDiff: "" });
      }
      throw new Error(`unexpected fetch ${path}`);
    };

    const inspection = await loadTaskInspection({ apiBaseUrl: "http://api.test", fetchImpl });
    const report = buildTaskReport(inspection);

    expect(inspection.task.id).toBe("task-1");
    expect(fetches).toContain("http://api.test/api/tasks/task-1/snapshot");
    expect(report).toContain("question-public-1");
    expect(report).toContain("Pick scope");
  });

  it("keeps a partial task inspection when a noncritical endpoint fails", async () => {
    const fetchImpl = async (url) => {
      const path = new URL(String(url)).pathname + new URL(String(url)).search;
      if (path === "/api/tasks/task-1") {
        return jsonResponse({ task: { id: "task-1", title: "Task", updatedAt: "2026-05-25T00:00:00.000Z" } });
      }
      if (path === "/api/tasks/task-1/snapshot") {
        return jsonResponse({
          task: { id: "task-1", title: "Task", stage: "executing", updatedAt: "2026-05-25T00:00:00.000Z" },
          transcript: [],
          permissions: [],
          artifacts: [],
          diff: { files: ["src/app.ts"], unifiedDiff: "" },
          logs: { lines: ["snapshot log"] }
        });
      }
      if (path === "/api/tasks/task-1/logs") {
        return jsonResponse({ error: "logs unavailable" }, 500);
      }
      if (path === "/api/tasks/task-1/events") {
        return jsonResponse({ events: [] });
      }
      if (path === "/api/tasks/task-1/permissions") {
        return jsonResponse({ permissions: [] });
      }
      if (path === "/api/tasks/task-1/diff") {
        return jsonResponse({ files: ["src/app.ts"], unifiedDiff: "" });
      }
      throw new Error(`unexpected fetch ${path}`);
    };

    const inspection = await loadTaskInspection({ apiBaseUrl: "http://api.test", taskId: "task-1", fetchImpl });
    const report = buildTaskReport(inspection);

    expect(inspection.errors).toHaveLength(1);
    expect(report).toContain("data warnings: 1");
    expect(report).toContain("logs unavailable");
    expect(report).toContain("src/app.ts");
    expect(report).toContain("snapshot log");
  });
});

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
