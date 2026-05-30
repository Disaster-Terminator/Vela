import { describe, expect, it } from "vitest";
import {
  competitionWorkflowCases,
  evaluateWorkflowSnapshot,
  formatCompetitionWorkflowEvalSummary,
  parseWorkflowEvalArgs,
  runCompetitionWorkflowEval
} from "../scripts/workflow-eval.mjs";

describe("competition workflow evaluator", () => {
  it("accepts a completed workflow snapshot with artifacts, plan, diff, verifier, and PR handoff", () => {
    const result = evaluateWorkflowSnapshot({
      workflowCase: competitionWorkflowCases[0],
      snapshot: fullSnapshot()
    });

    expect(result).toEqual({ status: "passed", issues: [] });
  });

  it("accepts the backend/system L2 comment likes case only when backend and frontend evidence are present", () => {
    const result = evaluateWorkflowSnapshot({
      workflowCase: competitionWorkflowCases.find((workflowCase) => workflowCase.id === "l2-comment-likes"),
      snapshot: fullStackCommentSnapshot()
    });

    expect(result).toEqual({ status: "passed", issues: [] });
  });

  it("accepts optional verifier commands that are not configured when required commands pass", () => {
    const snapshot = fullStackCommentSnapshot();
    snapshot.verify.commands = [
      { command: "npm run test", required: false, status: "not_configured" },
      { command: "npm run build -w frontend", required: true, status: "passed" }
    ];

    const result = evaluateWorkflowSnapshot({
      workflowCase: competitionWorkflowCases.find((workflowCase) => workflowCase.id === "l2-comment-likes"),
      snapshot
    });

    expect(result).toEqual({ status: "passed", issues: [] });
  });

  it("rejects the backend/system L2 case when verifier evidence lacks demand-level tests", () => {
    const snapshot = fullStackCommentSnapshot();
    snapshot.verify.commands = [{ command: "npm run build -w frontend", required: true, status: "passed" }];

    const result = evaluateWorkflowSnapshot({
      workflowCase: competitionWorkflowCases.find((workflowCase) => workflowCase.id === "l2-comment-likes"),
      snapshot
    });

    expect(result.status).toBe("failed");
    expect(result.issues).toContain("missing demand-level verifier command matching: npm run test");
  });

  it("rejects snapshots without any required passed verifier command", () => {
    const snapshot = fullSnapshot();
    snapshot.verify.commands = [{ command: "npm run test", required: false, status: "not_configured" }];

    const result = evaluateWorkflowSnapshot({
      workflowCase: competitionWorkflowCases[0],
      snapshot
    });

    expect(result.status).toBe("failed");
    expect(result.issues).toContain("missing passed verifier commands");
  });

  it("rejects the backend/system L2 case when backend evidence is missing", () => {
    const snapshot = fullStackCommentSnapshot();
    snapshot.evidence.plannedFiles = ["frontend/src/components/CommentList/CommentList.jsx"];
    snapshot.evidence.changedFiles = ["frontend/src/components/CommentList/CommentList.jsx"];
    snapshot.diff.files = ["frontend/src/components/CommentList/CommentList.jsx"];

    const result = evaluateWorkflowSnapshot({
      workflowCase: competitionWorkflowCases.find((workflowCase) => workflowCase.id === "l2-comment-likes"),
      snapshot
    });

    expect(result.status).toBe("failed");
    expect(result.issues).toContain("expected file not planned or changed: backend/controllers/comments.js");
  });

  it("rejects a thin wrapper snapshot that only has logs and a final stage", () => {
    const result = evaluateWorkflowSnapshot({
      workflowCase: competitionWorkflowCases[0],
      snapshot: {
        task: { stage: "pr_ready" },
        artifacts: [],
        logs: { lines: ["raw opencode output"] },
        diff: { files: [], source: "logs" },
        verify: { status: "missing", commands: [] },
        pr: { status: "not_ready" }
      }
    });

    expect(result.status).toBe("failed");
    expect(result.issues).toEqual(
      expect.arrayContaining([
        "missing artifact: requirement",
        "missing product-facing delivery plan",
        "missing context evidence files",
        "missing changed files evidence",
        "missing diff files",
        "diff source is not change_artifact: logs",
        "verify status is not passed: missing",
        "PR handoff is not ready or created: not_ready"
      ])
    );
  });

  it("rejects mock/fake diffs and internal prompt leakage", () => {
    const snapshot = fullSnapshot();
    snapshot.plan.goal = "You are executing a Vela internal prompt";
    snapshot.diff.unifiedDiff = "mock diff";

    const result = evaluateWorkflowSnapshot({
      workflowCase: competitionWorkflowCases[0],
      snapshot
    });

    expect(result.status).toBe("failed");
    expect(result.issues).toEqual(expect.arrayContaining(["delivery plan leaks internal prompt text", "diff contains mock/fake marker"]));
  });

  it("parses eval flags and formats a compact summary", () => {
    expect(parseWorkflowEvalArgs(["--api", "http://api.test", "--case", "l2-popular-tags-highlight", "--create-pr"])).toMatchObject({
      apiBaseUrl: "http://api.test",
      caseId: "l2-popular-tags-highlight",
      createPr: true
    });

    expect(
      formatCompetitionWorkflowEvalSummary({
        ok: true,
        apiBaseUrl: "http://api.test",
        results: [{ level: "L1", caseId: "l1-article-word-count", status: "passed", taskId: "task-1", stage: "pr_ready" }]
      })
    ).toContain("L1 l1-article-word-count: passed");
  });

  it("runs all competition cases through explicit PR creation and reports PR evidence", async () => {
    const fetchImpl = createWorkflowEvalFetch();

    const summary = await runCompetitionWorkflowEval({
      apiBaseUrl: "http://api.test",
      caseId: "all",
      createPr: true,
      intervalMs: 1,
      fetchImpl
    });

    expect(summary.results.map((result) => result.caseId)).toEqual(competitionWorkflowCases.map((workflowCase) => workflowCase.id));
    expect(summary.results).toEqual(
      competitionWorkflowCases.map((workflowCase, index) =>
        expect.objectContaining({
          caseId: workflowCase.id,
          level: workflowCase.level,
          status: "passed",
          stage: "pr_created",
          prStatus: "created",
          prUrl: `https://example.test/pr/${index + 1}`
        })
      )
    );
    expect(formatCompetitionWorkflowEvalSummary(summary)).toContain("pr=created");
    expect(fetchImpl.calls.filter((call) => call.endsWith("/pr")).length).toBe(competitionWorkflowCases.length);
  });
});

function fullSnapshot() {
  return {
    task: { stage: "pr_ready" },
    artifacts: [
      { kind: "requirement" },
      { kind: "dsl" },
      { kind: "skill_match" },
      { kind: "context_manifest" },
      { kind: "delivery_plan" },
      { kind: "opencode_execution" },
      { kind: "change_artifact" },
      { kind: "verify_report" }
    ],
    plan: {
      goal: "文章详情页展示字数统计",
      files: ["frontend/src/routes/Article/Article.jsx"],
      steps: ["在 Article 详情组件中派生字数", "渲染统计信息"],
      verifyCommands: ["npm run build -w frontend"]
    },
    evidence: {
      contextFiles: ["frontend/src/routes/Article/Article.jsx"],
      plannedFiles: ["frontend/src/routes/Article/Article.jsx"],
      changedFiles: ["frontend/src/routes/Article/Article.jsx"]
    },
    diff: {
      files: ["frontend/src/routes/Article/Article.jsx"],
      source: "change_artifact",
      unifiedDiff: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n+word count"
    },
    verify: {
      status: "passed",
      commands: [{ command: "npm run build -w frontend", status: "passed" }]
    },
    pr: { status: "ready", url: null }
  };
}

function fullStackCommentSnapshot() {
  const files = [
    "backend/controllers/comments.js",
    "backend/models/Comment.js",
    "backend/migrations/20220129141319-create-comment.js",
    "frontend/src/components/CommentList/CommentList.jsx"
  ];
  return {
    task: { stage: "pr_ready" },
    artifacts: [
      { kind: "requirement" },
      { kind: "dsl" },
      { kind: "skill_match" },
      { kind: "context_manifest" },
      { kind: "delivery_plan" },
      { kind: "opencode_execution" },
      { kind: "change_artifact" },
      { kind: "verify_report" }
    ],
    plan: {
      goal: "评论支持点赞",
      files,
      steps: ["扩展评论模型和 API", "更新评论列表展示点赞状态"],
      verifyCommands: ["npm run test", "npm run build -w frontend"]
    },
    evidence: {
      contextFiles: files,
      plannedFiles: files,
      changedFiles: files
    },
    diff: {
      files,
      source: "change_artifact",
      unifiedDiff: "diff --git a/backend/controllers/comments.js b/backend/controllers/comments.js\n+likesCount"
    },
    verify: {
      status: "passed",
      commands: [
        { command: "npm run test", status: "passed" },
        { command: "npm run build -w frontend", status: "passed" }
      ]
    },
    pr: { status: "ready", url: null }
  };
}

function createWorkflowEvalFetch() {
  const tasks = new Map();
  let nextTaskNumber = 1;
  const calls = [];

  const fetchImpl = async (url, init = {}) => {
    const requestUrl = new URL(String(url));
    const method = init.method ?? "GET";
    calls.push(`${method} ${requestUrl.pathname}`);

    if (method === "POST" && requestUrl.pathname === "/api/tasks") {
      const body = JSON.parse(String(init.body ?? "{}"));
      const workflowCase = competitionWorkflowCases.find((candidate) => candidate.requirement === body.requirement);
      const taskNumber = nextTaskNumber++;
      const taskId = `task-${taskNumber}`;
      tasks.set(taskId, { workflowCase, prCreated: false, prUrl: `https://example.test/pr/${taskNumber}` });
      return jsonResponse({ task: { id: taskId, title: workflowCase?.id ?? taskId, stage: "pr_ready" } }, 201);
    }

    const taskMatch = requestUrl.pathname.match(/^\/api\/tasks\/([^/]+)(?:\/(.+))?$/);
    if (!taskMatch) {
      throw new Error(`unexpected request ${method} ${requestUrl.pathname}`);
    }
    const taskId = decodeURIComponent(taskMatch[1]);
    const suffix = taskMatch[2] ?? "";
    const state = tasks.get(taskId);
    if (!state) {
      throw new Error(`unknown task ${taskId}`);
    }

    if (method === "POST" && suffix === "pr") {
      state.prCreated = true;
      return jsonResponse({ task: { id: taskId, title: state.workflowCase.id, stage: "pr_created" }, pr: { status: "created", url: state.prUrl } });
    }

    if (method === "GET" && suffix === "snapshot") {
      return jsonResponse(snapshotForWorkflowCase(state.workflowCase, state.prCreated, state.prUrl));
    }

    throw new Error(`unexpected request ${method} ${requestUrl.pathname}`);
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

function snapshotForWorkflowCase(workflowCase, prCreated, prUrl) {
  const snapshot = workflowCase.id === "l2-comment-likes" ? fullStackCommentSnapshot() : fullSnapshot();
  snapshot.task = { stage: prCreated ? "pr_created" : "pr_ready" };
  snapshot.artifacts = prCreated ? [...snapshot.artifacts, { kind: "pr_artifact" }] : snapshot.artifacts;
  snapshot.pr = prCreated ? { status: "created", url: prUrl } : { status: "ready", url: null };

  if (workflowCase.id !== "l2-comment-likes") {
    snapshot.plan.files = workflowCase.expectedFiles;
    snapshot.evidence.contextFiles = workflowCase.expectedFiles;
    snapshot.evidence.plannedFiles = workflowCase.expectedFiles;
    snapshot.evidence.changedFiles = workflowCase.expectedFiles;
    snapshot.diff.files = workflowCase.expectedFiles;
  }

  return snapshot;
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
