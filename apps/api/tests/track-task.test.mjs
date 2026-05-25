import { describe, expect, it } from "vitest";
import { buildTaskReport, resolveApiBaseUrl, selectTask } from "../scripts/track-task.mjs";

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
          { id: "e2", type: "permission_requested", stage: "waiting_permission", createdAt: "2026-05-25T08:00:00.000Z" }
        ]
      },
      logs: { text: "one\ntwo\nthree" },
      permissions: { permissions: [{ id: "permission-1", title: "Run test", patterns: ["pnpm test"] }] },
      diff: { files: ["src/app.ts"], unifiedDiff: "+changed" }
    });

    expect(report).toContain("task-1");
    expect(report).toContain("stage: waiting_permission");
    expect(report).toContain("runtime: running");
    expect(report).toContain("question-public-1");
    expect(report).toContain("Which area should change?");
    expect(report).toContain("permission-1");
    expect(report).toContain("src/app.ts");
    expect(report).toContain("two");
    expect(report).toContain("three");
  });
});
