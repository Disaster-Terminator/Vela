import { describe, expect, it } from "vitest";
import {
  formatLiveBlockingSmokeSummary,
  parseLiveBlockingArgs,
  runLiveBlockingSmoke,
  runtimeDirectoryForTask
} from "../scripts/live-blocking-smoke.mjs";

describe("live blocking smoke operator helper", () => {
  it("parses API, web, project root, and worktree root flags", () => {
    expect(
      parseLiveBlockingArgs([
        "--api",
        "http://api.test",
        "--web",
        "http://web.test",
        "--project-root",
        "/repo",
        "--worktree-root",
        ".runtime/worktrees"
      ])
    ).toMatchObject({
      apiBaseUrl: "http://api.test",
      webBaseUrl: "http://web.test",
      projectRoot: "/repo",
      worktreeRoot: ".runtime/worktrees"
    });
  });

  it("uses INIT_CWD as the project root fallback to match runtime worktree binding", () => {
    expect(parseLiveBlockingArgs([], { INIT_CWD: "/repo", VELA_WEB_BASE_URL: "http://web.test" })).toMatchObject({
      projectRoot: "/repo",
      webBaseUrl: "http://web.test"
    });
  });

  it("resolves task runtime directories from project and worktree roots", () => {
    expect(runtimeDirectoryForTask({ projectRoot: "/repo", worktreeRoot: ".vela/worktrees", taskId: "task-1" })).toBe(
      "/repo/.vela/worktrees/task-1"
    );
    expect(runtimeDirectoryForTask({ projectRoot: "/repo", worktreeRoot: "/tmp/worktrees", taskId: "task-1" })).toBe("/tmp/worktrees/task-1");
  });

  it("seeds OpenCode-shaped question and permission blocking tasks", async () => {
    const calls = [];
    const taskIds = ["question-task", "permission-task"];
    const blocking = new Map();
    const fetchImpl = async (url, init) => {
      const request = new Request(url, init);
      const path = new URL(request.url).pathname;
      const method = request.method;
      calls.push(`${method} ${path}`);

      if (path === "/api/runtime/status") {
        return jsonResponse({ mode: "full_runtime", worktreeRoot: ".vela/worktrees" });
      }
      if (path === "/api/tasks" && method === "POST") {
        return jsonResponse({ task: { id: taskIds.shift(), stage: "clarifying" } }, 201);
      }
      const taskId = path.split("/")[3];
      if (path.endsWith("/snapshot") && method === "GET") {
        return jsonResponse(snapshot(taskId, blocking.get(taskId)));
      }
      if (path.endsWith("/clarifications") && method === "POST") {
        return jsonResponse({ task: { id: taskId, stage: "waiting_user" } });
      }
      if (path.endsWith("/runtime-events") && method === "POST") {
        const body = await request.json();
        expect(body.directory).toBe(`/repo/.vela/worktrees/${taskId}`);
        expect(body.payload.properties.sessionID).toBe(`pending-${taskId}`);
        if (body.payload.type === "question.asked") {
          blocking.set(taskId, {
            kind: "question",
            source: "opencode_runtime",
            question: {
              answerMode: "runtime_question",
              questionId: "question-public-1",
              questions: body.payload.properties.questions
            }
          });
          return jsonResponse({ accepted: true });
        }
        if (body.payload.type === "permission.asked") {
          blocking.set(taskId, {
            kind: "permission",
            source: "opencode_runtime",
            permission: {
              id: "permission-public-1",
              title: "bash",
              command: "git push origin main",
              patterns: ["git push"],
              always: ["git push *"]
            }
          });
          return jsonResponse({ accepted: true, permissionId: "permission-public-1" });
        }
      }
      throw new Error(`unexpected request ${method} ${path}`);
    };

    const summary = await runLiveBlockingSmoke({
      apiBaseUrl: "http://api.test",
      webBaseUrl: "http://web.test",
      projectRoot: "/repo",
      fetchImpl
    });

    expect(summary).toMatchObject({
      ok: true,
      question: { taskId: "question-task", questionId: "question-public-1" },
      permission: { taskId: "permission-task", permissionId: "permission-public-1" }
    });
    expect(formatLiveBlockingSmokeSummary(summary)).toContain("question.url: http://web.test/tasks/question-task");
    expect(formatLiveBlockingSmokeSummary(summary)).toContain("permission.url: http://web.test/tasks/permission-task");
    expect(calls).toContain("POST /api/tasks/question-task/runtime-events");
    expect(calls).toContain("POST /api/tasks/permission-task/runtime-events");
  });

  it("accepts a full-runtime task that is still clarifying once its runtime binding is visible", async () => {
    const calls = [];
    const taskIds = ["delayed-question-task", "delayed-permission-task"];
    const blocking = new Map();
    let snapshotReads = 0;
    const fetchImpl = async (url, init) => {
      const request = new Request(url, init);
      const path = new URL(request.url).pathname;
      const method = request.method;
      calls.push(`${method} ${path}`);

      if (path === "/api/runtime/status") {
        return jsonResponse({ mode: "full_runtime", worktreeRoot: ".vela/worktrees" });
      }
      if (path === "/api/tasks" && method === "POST") {
        return jsonResponse({ task: { id: taskIds.shift(), stage: "clarifying" } }, 201);
      }
      const taskId = path.split("/")[3];
      if (path.endsWith("/snapshot") && method === "GET") {
        snapshotReads += 1;
        if (blocking.has(taskId)) {
          return jsonResponse(snapshot(taskId, blocking.get(taskId)));
        }
        return jsonResponse({
          task: { id: taskId, title: taskId, stage: "clarifying" },
          runtime: { status: "planning" },
          transcript: [],
          blockingInteraction: undefined
        });
      }
      if (path.endsWith("/runtime-events") && method === "POST") {
        const body = await request.json();
        if (body.payload.type === "question.asked") {
          blocking.set(taskId, {
            kind: "question",
            source: "opencode_runtime",
            question: {
              answerMode: "runtime_question",
              questionId: "question-public-1",
              questions: body.payload.properties.questions
            }
          });
          return jsonResponse({ accepted: true });
        }
        if (body.payload.type === "permission.asked") {
          blocking.set(taskId, {
            kind: "permission",
            source: "opencode_runtime",
            permission: {
              id: "permission-public-1",
              title: "bash",
              command: "git push origin main",
              patterns: ["git push"],
              always: ["git push *"]
            }
          });
          return jsonResponse({ accepted: true, permissionId: "permission-public-1" });
        }
      }
      throw new Error(`unexpected request ${method} ${path}`);
    };

    const summary = await runLiveBlockingSmoke({
      apiBaseUrl: "http://api.test",
      webBaseUrl: "http://web.test",
      projectRoot: "/repo",
      questionRequirement: "question",
      permissionRequirement: "permission",
      fetchImpl
    });

    expect(summary.ok).toBe(true);
    expect(snapshotReads).toBeGreaterThan(0);
    expect(calls).not.toContain("POST /api/tasks/delayed-question-task/clarifications");
  });
});

function snapshot(taskId, blockingInteraction) {
  return {
    task: { id: taskId, title: taskId, stage: blockingInteraction?.kind === "permission" ? "waiting_permission" : "waiting_user" },
    runtime: { status: "ready" },
    transcript: blockingInteraction
      ? []
      : [
          {
            question: {
              answerMode: "clarification",
              questionId: "clarify",
              questions: [{ slot: "placement", question: "Where?", options: [{ label: "Article" }] }]
            }
          }
        ],
    blockingInteraction
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
