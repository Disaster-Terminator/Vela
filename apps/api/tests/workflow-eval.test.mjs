import { describe, expect, it } from "vitest";
import {
  competitionWorkflowCases,
  evaluateWorkflowSnapshot,
  formatCompetitionWorkflowEvalSummary,
  parseWorkflowEvalArgs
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
