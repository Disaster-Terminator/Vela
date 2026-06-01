import { describe, expect, it } from "vitest";
import {
  activeClarificationQuestion,
  activeRuntimeQuestion,
  clarificationAnswers,
  formatLiveP0SmokeSummary,
  parseLiveSmokeArgs,
  runLiveP0Smoke,
  runtimeQuestionAnswers
} from "../scripts/live-p0-smoke.mjs";

describe("live P0 smoke operator helper", () => {
  it("builds recommended clarification answers from snapshot questions", () => {
    const snapshot = {
      transcript: [
        {
          question: {
            answerMode: "clarification",
            questionId: "vela.requirement.v1:clarification-questions",
            questions: [
              {
                slot: "placement",
                question: "展示在哪里？",
                options: [
                  { label: "正文下方，评论区上方", description: "推荐：不打断阅读正文" },
                  { label: "标题元信息下方", description: "更显眼" }
                ]
              }
            ]
          }
        }
      ]
    };

    expect(clarificationAnswers(activeClarificationQuestion(snapshot))).toEqual([
      { slot: "placement", value: "正文下方，评论区上方" }
    ]);
  });

  it("fails early when a live clarifying task has no runtime binding", async () => {
    /** @type {typeof fetch} */
    const fetchImpl = async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === "/api/tasks" && init?.method === "POST") {
        return jsonResponse({ task: { id: "task-1", stage: "clarifying" } }, 201);
      }
      if (path === "/api/tasks/task-1/snapshot") {
        return jsonResponse({
          task: { id: "task-1", stage: "clarifying" },
          runtime: null,
          transcript: [
            {
              question: {
                answerMode: "clarification",
                questionId: "clarify",
                questions: [{ slot: "placement", question: "Where?", options: [{ label: "Article" }] }]
              }
            }
          ]
        });
      }
      throw new Error(`unexpected request ${init?.method ?? "GET"} ${path}`);
    };

    await expect(runLiveP0Smoke({ apiBaseUrl: "http://api.test", fetchImpl })).rejects.toThrow(/no runtime binding/);
  });

  it("drives a running API task through clarify, plan acceptance, execution, and PR creation", async () => {
    /** @type {string[]} */
    const calls = [];
    let stage = "clarifying";
    let prCreated = false;
    /** @type {typeof fetch} */
    const fetchImpl = async (url, init) => {
      const path = new URL(String(url)).pathname;
      const method = init?.method ?? "GET";
      calls.push(`${method} ${path}`);
      if (path === "/api/tasks" && method === "POST") {
        return jsonResponse({ task: { id: "task-1", stage } }, 201);
      }
      if (path === "/api/tasks/task-1/snapshot") {
        return jsonResponse(snapshot(stage, prCreated));
      }
      if (path === "/api/tasks/task-1/clarifications" && method === "POST") {
        stage = "waiting_user";
        return jsonResponse({ task: { id: "task-1", stage } });
      }
      if (path === "/api/tasks/task-1/plan/accept" && method === "POST") {
        stage = "pr_ready";
        return jsonResponse({ task: { id: "task-1", stage } });
      }
      if (path === "/api/tasks/task-1/pr" && method === "POST") {
        stage = "pr_created";
        prCreated = true;
        return jsonResponse({ task: { id: "task-1", stage }, pr: { status: "created", url: "https://example.test/pr/1" } });
      }
      throw new Error(`unexpected request ${method} ${path}`);
    };

    const summary = await runLiveP0Smoke({ apiBaseUrl: "http://api.test", fetchImpl, createPr: true, intervalMs: 1 });

    expect(calls).toEqual([
      "POST /api/tasks",
      "GET /api/tasks/task-1/snapshot",
      "POST /api/tasks/task-1/clarifications",
      "GET /api/tasks/task-1/snapshot",
      "POST /api/tasks/task-1/plan/accept",
      "GET /api/tasks/task-1/snapshot",
      "POST /api/tasks/task-1/pr",
      "GET /api/tasks/task-1/snapshot"
    ]);
    expect(summary.stage).toBe("pr_created");
    expect(summary.diff.files).toEqual(["frontend/src/routes/Article/Article.jsx"]);
    expect(summary.pr.url).toBe("https://example.test/pr/1");
    expect(formatLiveP0SmokeSummary(summary)).toContain("Vela live P0 smoke");
  });

  it("waits while OpenCode is still planning in the clarifying stage", async () => {
    /** @type {string[]} */
    const calls = [];
    let snapshotCount = 0;
    let stage = "clarifying";
    /** @type {typeof fetch} */
    const fetchImpl = async (url, init) => {
      const path = new URL(String(url)).pathname;
      const method = init?.method ?? "GET";
      calls.push(`${method} ${path}`);
      if (path === "/api/tasks" && method === "POST") {
        return jsonResponse({ task: { id: "task-1", stage } }, 201);
      }
      if (path === "/api/tasks/task-1/snapshot") {
        snapshotCount += 1;
        if (snapshotCount >= 3 && stage === "clarifying") {
          stage = "waiting_user";
        }
        return jsonResponse({
          ...snapshot(stage, false),
          transcript: stage === "clarifying" ? [] : snapshot(stage, false).transcript,
          controls: { canAcceptPlan: stage === "waiting_user" }
        });
      }
      if (path === "/api/tasks/task-1/plan/accept" && method === "POST") {
        stage = "pr_ready";
        return jsonResponse({ task: { id: "task-1", stage } });
      }
      throw new Error(`unexpected request ${method} ${path}`);
    };

    const summary = await runLiveP0Smoke({ apiBaseUrl: "http://api.test", fetchImpl, intervalMs: 1 });

    expect(summary.stage).toBe("pr_ready");
    expect(calls).toContain("POST /api/tasks/task-1/plan/accept");
    expect(calls.filter((call) => call === "GET /api/tasks/task-1/snapshot").length).toBeGreaterThanOrEqual(3);
  });

  it("accepts repairable delivery-evidence stages as live smoke completion", async () => {
    let stage = "waiting_user";
    const fetchImpl = async (url, init) => {
      const path = new URL(String(url)).pathname;
      const method = init?.method ?? "GET";
      if (path === "/api/tasks" && method === "POST") {
        return jsonResponse({ task: { id: "task-1", stage } }, 201);
      }
      if (path === "/api/tasks/task-1/snapshot") {
        return jsonResponse(snapshot(stage, false));
      }
      if (path === "/api/tasks/task-1/plan/accept" && method === "POST") {
        stage = "needs_repair";
        return jsonResponse({ task: { id: "task-1", stage } });
      }
      throw new Error(`unexpected request ${method} ${path}`);
    };

    const summary = await runLiveP0Smoke({ apiBaseUrl: "http://api.test", fetchImpl, intervalMs: 1 });

    expect(summary.stage).toBe("needs_repair");
    expect(formatLiveP0SmokeSummary(summary)).toContain("stage: needs_repair");
  });

  it("includes the latest task error code when live smoke hits a terminal failure stage", async () => {
    const fetchImpl = async (url, init) => {
      const path = new URL(String(url)).pathname;
      const method = init?.method ?? "GET";
      if (path === "/api/tasks" && method === "POST") {
        return jsonResponse({ task: { id: "task-1", stage: "failed" } }, 201);
      }
      if (path === "/api/tasks/task-1/snapshot") {
        return jsonResponse(snapshot("failed", false));
      }
      if (path === "/api/tasks/task-1/events") {
        return jsonResponse({
          events: [
            {
              type: "error",
              payload: {
                code: "opencode_planning_start_timeout",
                message: "OpenCode planning start did not finish within 5ms."
              }
            }
          ]
        });
      }
      throw new Error(`unexpected request ${method} ${path}`);
    };

    await expect(runLiveP0Smoke({ apiBaseUrl: "http://api.test", fetchImpl, intervalMs: 1 })).rejects.toThrow(
      "opencode_planning_start_timeout"
    );
  });

  it("refuses to mutate an existing task unless explicitly forced", async () => {
    const fetchImpl = async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === "/api/tasks/task-1") {
        return jsonResponse({ task: { id: "task-1", stage: "waiting_user" } });
      }
      if (path === "/api/tasks/task-1/snapshot") {
        return jsonResponse(snapshot("waiting_user", false));
      }
      throw new Error(`unexpected request ${path}`);
    };

    await expect(runLiveP0Smoke({ apiBaseUrl: "http://api.test", taskId: "task-1", fetchImpl })).rejects.toThrow(
      /--force-existing-task/
    );
  });

  it("builds runtime question answer arrays for the OpenCode question endpoint", () => {
    const question = activeRuntimeQuestion({
      transcript: [
        {
          question: {
            answerMode: "runtime_question",
            questionId: "que_1",
            questions: [
              {
                question: "哪些页面需要改？",
                options: [
                  { label: "Article", description: "文章详情页" },
                  { label: "Profile", description: "用户页" }
                ]
              },
              {
                question: "如何处理空正文？",
                options: [{ label: "显示 0 字", description: "推荐：字段稳定" }]
              }
            ]
          }
        }
      ]
    });

    expect(runtimeQuestionAnswers(question)).toEqual([["Article"], ["显示 0 字"]]);
  });

  it("does not auto-approve dependency installation permissions", async () => {
    const fetchImpl = async (url, init) => {
      const path = new URL(String(url)).pathname;
      const method = init?.method ?? "GET";
      if (path === "/api/tasks" && method === "POST") {
        return jsonResponse({ task: { id: "task-1", stage: "executing" } }, 201);
      }
      if (path === "/api/tasks/task-1/snapshot") {
        return jsonResponse({
          ...snapshot("executing", false),
          permissions: [
            {
              id: "perm-install",
              title: "bash",
              command: "npm install --save-dev jsdom",
              risk: "changes package.json and package-lock.json",
              patterns: ["npm install --save-dev jsdom"]
            }
          ]
        });
      }
      throw new Error(`unexpected request ${method} ${path}`);
    };

    await expect(
      runLiveP0Smoke({ apiBaseUrl: "http://api.test", fetchImpl, permissionReply: "once", intervalMs: 1 })
    ).rejects.toThrow(/Refusing to auto-approve permission perm-install/);
  });

  it("parses opt-in PR and runtime-answer flags", () => {
    expect(parseLiveSmokeArgs(["--api", "http://api.test", "--create-pr", "--auto-runtime-questions", "--force-existing-task", "--permission-reply", "once"])).toMatchObject({
      apiBaseUrl: "http://api.test",
      createPr: true,
      autoRuntimeQuestions: true,
      forceExistingTask: true,
      permissionReply: "once"
    });
  });
});

function snapshot(stage, prCreated) {
  return {
    task: { id: "task-1", title: "Article word count", stage },
    runtime: { status: stage === "pr_ready" || stage === "pr_created" ? "ready" : "executing", worktree: { branch: "vela/task-1" } },
    transcript:
      stage === "clarifying"
        ? [
            {
              question: {
                answerMode: "clarification",
                questionId: "clarify",
                questions: [
                  {
                    slot: "placement",
                    question: "Where?",
                    options: [{ label: "正文下方，评论区上方", description: "推荐：不打断阅读正文" }]
                  }
                ]
              }
            }
          ]
        : [],
    permissions: [],
    artifacts: [
      { kind: "requirement" },
      { kind: "dsl" },
      { kind: "change_artifact" },
      { kind: "verify_report" },
      ...(prCreated ? [{ kind: "pr_artifact" }] : [])
    ],
    diff: { files: ["frontend/src/routes/Article/Article.jsx"], source: "change_artifact" },
    logs: { lines: ["created", "executed"] },
    verify: { status: "passed", commands: [{ command: "npm run build -w frontend", status: "passed" }] },
    pr: prCreated ? { status: "created", url: "https://example.test/pr/1" } : { status: "ready", url: null }
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
