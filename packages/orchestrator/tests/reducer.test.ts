import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { RequirementDsl, TaskRuntimeBinding } from "@vela/core";
import {
  buildVelaClarificationQuestions,
  buildVelaPlanningArtifactsFromWorktree,
  buildVelaExecutionContract,
  createInitialTaskState,
  executeTaskCommand,
  IllegalTaskCommandError,
  recordArtifact,
  transitionTaskStage,
  validateVelaPlanQuality
} from "../src/index.js";

const articleDsl: RequirementDsl = {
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

describe("Vela stage reducer", () => {
  it("allows the frozen happy-path stage sequence", () => {
    const stages = [
      "clarifying",
      "requirement_ready",
      "dsl_ready",
      "skill_matched",
      "context_ready",
      "plan_ready",
      "waiting_user",
      "executing",
      "diff_ready",
      "auditing",
      "audit_passed",
      "verifying",
      "verified",
      "pr_ready",
      "pr_created"
    ] as const;

    const finalState = stages.reduce(
      (state, stage) => transitionTaskStage(state, stage),
      createInitialTaskState("task-1")
    );

    expect(finalState.stage).toBe("pr_created");
  });

  it("rejects illegal jumps that bypass artifact gates", () => {
    expect(() => transitionTaskStage(createInitialTaskState("task-1"), "executing")).toThrow(
      /Illegal stage transition/
    );
  });

  it("supports waiting for permission during execution and resuming execution", () => {
    const executing = transitionTaskStage(
      transitionTaskStage(createInitialTaskState("task-1"), "clarifying"),
      "requirement_ready"
    );
    const forcedExecuting = { ...executing, stage: "executing" as const };

    expect(transitionTaskStage(forcedExecuting, "waiting_permission").stage).toBe("waiting_permission");
    expect(transitionTaskStage({ ...forcedExecuting, stage: "waiting_permission" }, "executing").stage).toBe(
      "executing"
    );
  });

  it("allows retry from failed but keeps cancelled terminal", () => {
    const failed = { ...createInitialTaskState("task-1"), stage: "failed" as const };
    expect(transitionTaskStage(failed, "executing").stage).toBe("executing");

    const cancelled = { ...createInitialTaskState("task-1"), stage: "cancelled" as const };
    expect(() => transitionTaskStage(cancelled, "executing")).toThrow(/Illegal stage transition/);
  });

  it("marks downstream artifacts stale when requirement changes", () => {
    const state = createInitialTaskState("task-1");
    const withArtifacts = [
      "requirement",
      "dsl",
      "skill_match",
      "context_manifest",
      "delivery_plan",
      "opencode_execution",
      "change_artifact",
      "verify_report",
      "pr_artifact"
    ].reduce(
      (current, kind) =>
        recordArtifact(current, {
          id: `artifact-${kind}`,
          kind,
          version: 1,
          status: "current"
        }),
      state
    );

    const updated = recordArtifact(withArtifacts, {
      id: "artifact-requirement-v2",
      kind: "requirement",
      version: 2,
      status: "current"
    });

    expect(updated.artifacts.requirement?.status).toBe("current");
    expect(updated.artifacts.dsl?.status).toBe("stale");
    expect(updated.artifacts.pr_artifact?.status).toBe("stale");
  });

  it("applies user and runtime commands through the reducer", () => {
    expect(executeTaskCommand({ ...createInitialTaskState("task-1"), stage: "waiting_user" }, { type: "accept_plan" }).stage).toBe(
      "executing"
    );
    expect(
      executeTaskCommand({ ...createInitialTaskState("task-1"), stage: "executing" }, { type: "abort_execution" }).stage
    ).toBe("cancelled");
    expect(
      executeTaskCommand({ ...createInitialTaskState("task-1"), stage: "failed" }, { type: "retry_from_failed" }).stage
    ).toBe("executing");
    expect(
      executeTaskCommand({ ...createInitialTaskState("task-1"), stage: "waiting_permission" }, { type: "resolve_permission" }).stage
    ).toBe("executing");
    expect(executeTaskCommand({ ...createInitialTaskState("task-1"), stage: "pr_ready" }, { type: "create_pr" }).stage).toBe(
      "pr_created"
    );
  });

  it("rejects commands that do not match the current stage", () => {
    const rejected = [
      [{ ...createInitialTaskState("task-1"), stage: "clarifying" as const }, { type: "accept_plan" as const }],
      [{ ...createInitialTaskState("task-1"), stage: "executing" as const }, { type: "accept_plan" as const }],
      [{ ...createInitialTaskState("task-1"), stage: "cancelled" as const }, { type: "accept_plan" as const }],
      [{ ...createInitialTaskState("task-1"), stage: "waiting_user" as const }, { type: "abort_execution" as const }],
      [{ ...createInitialTaskState("task-1"), stage: "pr_created" as const }, { type: "abort_execution" as const }],
      [{ ...createInitialTaskState("task-1"), stage: "clarifying" as const }, { type: "retry_from_failed" as const }],
      [{ ...createInitialTaskState("task-1"), stage: "pr_created" as const }, { type: "retry_from_failed" as const }],
      [{ ...createInitialTaskState("task-1"), stage: "clarifying" as const }, { type: "resolve_permission" as const }],
      [{ ...createInitialTaskState("task-1"), stage: "verified" as const }, { type: "create_pr" as const }]
    ] as const;

    for (const [state, command] of rejected) {
      expect(() => executeTaskCommand(state, command)).toThrow(IllegalTaskCommandError);
      expect(() => executeTaskCommand(state, command)).toThrow(/Illegal task command/);
    }
  });

  it("derives clarification questions through the matched Vela skill packet", () => {
    const questions = buildVelaClarificationQuestions(articleDsl);

    expect(questions.map((question) => question.slot)).toEqual(["placement", "emptyBodyBehavior"]);
    expect(questions[0]).toMatchObject({
      question: "派生信息应该展示在页面的哪个位置？"
    });
  });

  it("builds planning artifacts from the bound task worktree without creating a second runtime", () => {
    const worktreePath = createConduitWorktreeFixture();
    const binding = taskRuntimeBinding({
      worktreePath,
      sessionId: "ses_primary"
    });

    const artifacts = buildVelaPlanningArtifactsFromWorktree({
      requirement: { summary: "文章详情页正文下方展示字数统计" },
      dsl: articleDsl,
      binding
    });

    expect(artifacts.skillMatch).toMatchObject({
      schemaVersion: "vela.skill_match.v1",
      skillId: "frontend-display-derived-field",
      matchedIntents: ["intent:frontend.display_derived_field"]
    });
    expect(artifacts.contextManifest.files[0]).toMatchObject({
      path: "frontend/src/routes/Article/Article.jsx",
      selectedBy: "skill:frontend-display-derived-field"
    });
    expect(artifacts.contextManifest.baseSha).toBe(git(worktreePath, "rev-parse", "HEAD"));
    expect(artifacts.deliveryPlan).toMatchObject({
      schemaVersion: "vela.plan.v1",
      goal: "文章详情页正文下方展示字数统计",
      files: expect.arrayContaining(["frontend/src/routes/Article/Article.jsx"]),
      verifyCommands: expect.arrayContaining([{ command: "npm run build -w frontend", required: true }])
    });
    expect(binding.runtime.primarySessionRef.rawId).toBe("ses_primary");
  });

  it("builds an OpenCode execution contract from task artifacts and the bound primary session", () => {
    const contract = buildVelaExecutionContract({
      taskId: "task-1",
      binding: taskRuntimeBinding({ worktreePath: ".vela/worktrees/task-1", sessionId: "ses_primary" }),
      artifacts: {
        requirement: { id: "artifact-requirement", kind: "requirement", version: 1, status: "current" },
        dsl: { id: "artifact-dsl", kind: "dsl", version: 2, status: "current" },
        contextManifest: { id: "artifact-context", kind: "context_manifest", version: 3, status: "current" },
        plan: { id: "artifact-plan", kind: "delivery_plan", version: 4, status: "current" }
      },
      dsl: articleDsl,
      deliveryPlan: {
        schemaVersion: "vela.plan.v1",
        goal: "在文章详情页展示字数统计",
        files: ["frontend/src/routes/Article/Article.jsx"],
        steps: ["在 Article 详情组件中派生字数", "在正文下方渲染统计信息", "新增或更新行为测试覆盖字数展示"],
        outOfScope: [],
        verifyCommands: [{ command: "npm run test", required: true }],
        risks: []
      }
    });

    expect(contract).toMatchObject({
      schemaVersion: "vela.execution.v1",
      taskId: "task-1",
      worktreePath: ".vela/worktrees/task-1",
      runtime: {
        bindingId: "runtime-1",
        worktreeId: "worktree-1",
        executionRunId: "execution-1",
        primarySessionRef: { rawId: "ses_primary" }
      },
      sourceArtifactVersions: {
        requirement: { id: "artifact-requirement", version: 1 },
        dsl: { id: "artifact-dsl", version: 2 },
        contextManifest: { id: "artifact-context", version: 3 },
        plan: { id: "artifact-plan", version: 4 }
      },
      skillContract: { id: "frontend-display-derived-field" },
      instructions: "Execute only the accepted delivery plan for this Vela task."
    });
    expect(contract.skillContract.hash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(contract.executionPolicy).toMatchObject({
      source: "accepted_plan",
      plannedFiles: expect.arrayContaining([expect.objectContaining({ path: "frontend/src/routes/Article/Article.jsx", operation: "modify" })]),
      safetyDenyGlobs: expect.arrayContaining([".git/**", "node_modules/**", "**/pnpm-lock.yaml"]),
      requiresPlanRevisionWhen: expect.arrayContaining(["touch_outside_planned_files"])
    });
    expect(contract.executionPolicy.safetyDenyGlobs).not.toContain("backend/**");
  });

  it("builds execution policy from the accepted plan instead of the matched skill", () => {
    const contract = buildVelaExecutionContract({
      taskId: "task-updated-at",
      binding: taskRuntimeBinding({ worktreePath: ".vela/worktrees/task-updated-at", sessionId: "ses_primary" }),
      artifacts: {
        requirement: { id: "artifact-requirement", kind: "requirement", version: 1, status: "current" },
        dsl: { id: "artifact-dsl", kind: "dsl", version: 1, status: "current" },
        contextManifest: { id: "artifact-context", kind: "context_manifest", version: 1, status: "current" },
        plan: { id: "artifact-plan", kind: "delivery_plan", version: 1, status: "current" }
      },
      dsl: {
        schemaVersion: "vela.dsl.v1",
        intent: "frontend.display_existing_api_field",
        entity: "Article",
        layers: ["frontend"],
        surfaces: [{ kind: "article_detail", componentHint: "Article" }],
        fields: [{ name: "updatedAt", source: "Article.updatedAt" }],
        constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
        acceptanceCriteria: ["展示最后编辑时间"],
        verify: { commands: [{ command: "npm run test", required: true }] }
      },
      deliveryPlan: {
        schemaVersion: "vela.plan.v1",
        goal: "展示最后编辑时间并验证后端更新会刷新 updatedAt",
        files: ["frontend/src/routes/Article/Article.jsx", "backend/controllers/articles.js", "backend/tests/articles.test.js"],
        steps: ["检查后端 update 路径", "添加后端行为测试", "展示 updatedAt"],
        outOfScope: [],
        verifyCommands: [{ command: "npm run test", required: true }],
        risks: []
      }
    });

    expect(contract.executionPolicy.plannedFiles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "frontend/src/routes/Article/Article.jsx", operation: "modify" }),
        expect.objectContaining({ path: "backend/controllers/articles.js", operation: "inspect" }),
        expect.objectContaining({ path: "backend/tests/articles.test.js", operation: "create" })
      ])
    );
    expect(contract.executionPolicy.safetyDenyGlobs).not.toContain("backend/**");
    expect(contract.executionPolicy.requiresPlanRevisionWhen).toContain("touch_outside_planned_files");
    expect(contract.skillContract.id).toBe("frontend-display-existing-api-field");
  });

  it("passes a concrete product-facing plan with context evidence and verifier commands", () => {
    const result = validateVelaPlanQuality({
      plan: {
        schemaVersion: "vela.plan.v1",
        goal: "在文章详情页展示字数统计",
        files: ["frontend/src/routes/Article/Article.jsx"],
        steps: ["在 Article 详情组件中派生字数", "在正文下方渲染统计信息", "新增或更新行为测试覆盖字数展示"],
        outOfScope: ["后端持久化字段"],
        verifyCommands: [{ command: "npm run test", required: true }],
        risks: []
      },
      dsl: articleDsl,
      contextManifest: contextManifestFor(["frontend/src/routes/Article/Article.jsx"])
    });

    expect(result).toEqual({ status: "passed", issues: [] });
  });

  it("rejects plans with internal prompt leakage before execution", () => {
    const result = validateVelaPlanQuality({
      plan: {
        schemaVersion: "vela.plan.v1",
        goal: "You are executing the accepted Vela plan",
        files: ["frontend/src/routes/Article/Article.jsx"],
        steps: ["Execute only the accepted delivery plan for this Vela task."],
        outOfScope: [],
        verifyCommands: [{ command: "npm run test", required: true }],
        risks: []
      },
      dsl: articleDsl,
      contextManifest: contextManifestFor(["frontend/src/routes/Article/Article.jsx"])
    });

    expect(result.status).toBe("failed");
    expect(result.issues.map((issue) => issue.code)).toContain("internal_prompt_leak");
  });

  it("rejects plans without selected context evidence or acceptance criteria", () => {
    const result = validateVelaPlanQuality({
      plan: {
        schemaVersion: "vela.plan.v1",
        goal: "展示字数统计",
        files: ["frontend/src/routes/Article/Article.jsx"],
        steps: ["修改 Article 详情组件"],
        outOfScope: [],
        verifyCommands: [{ command: "npm run test", required: true }],
        risks: []
      },
      dsl: { ...articleDsl, acceptanceCriteria: [] },
      contextManifest: contextManifestFor([])
    });

    expect(result.status).toBe("failed");
    expect(result.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["missing_context_evidence", "missing_acceptance_criteria"])
    );
  });

  it("rejects plans that only list build or syntax checks instead of a behavior test contract", () => {
    const result = validateVelaPlanQuality({
      plan: {
        schemaVersion: "vela.plan.v1",
        goal: "在文章详情页展示字数统计",
        files: ["frontend/src/routes/Article/Article.jsx"],
        steps: ["在 Article 详情组件中派生字数", "在正文下方渲染统计信息"],
        outOfScope: [],
        verifyCommands: [{ command: "npm run build -w frontend", required: true }],
        risks: []
      },
      dsl: articleDsl,
      contextManifest: contextManifestFor(["frontend/src/routes/Article/Article.jsx"])
    });

    expect(result.status).toBe("failed");
    expect(result.issues.map((issue) => issue.code)).toContain("missing_behavior_test_contract");
  });

  it("rejects production-change plans that do not add behavior tests or record an explicit test exemption", () => {
    const result = validateVelaPlanQuality({
      plan: {
        schemaVersion: "vela.plan.v1",
        goal: "在文章详情页展示最后编辑时间",
        files: ["frontend/src/components/ArticleMeta/ArticleMeta.jsx", "frontend/src/helpers/timeAgo.js"],
        steps: ["新增 timeAgo 工具", "在 ArticleMeta 中展示最后编辑时间"],
        outOfScope: ["后端变更"],
        verifyCommands: [{ command: "npm run test", required: true }],
        risks: []
      },
      dsl: {
        ...articleDsl,
        intent: "frontend.display_existing_api_field",
        fields: [{ name: "updatedAt", source: "Article.updatedAt" }],
        acceptanceCriteria: ["文章详情页展示最后编辑时间"]
      },
      contextManifest: contextManifestFor(["frontend/src/components/ArticleMeta/ArticleMeta.jsx", "frontend/src/helpers/timeAgo.js"])
    });

    expect(result.status).toBe("failed");
    expect(result.issues.map((issue) => issue.code)).toContain("missing_behavior_test_evidence");
  });

  it("accepts concrete behavior test files as production-change test evidence", () => {
    const result = validateVelaPlanQuality({
      plan: {
        schemaVersion: "vela.plan.v1",
        goal: "在文章详情页展示字数和预计阅读时间",
        files: [
          "frontend/src/routes/Article/Article.jsx",
          "frontend/src/helpers/wordCounter.js",
          "frontend/src/helpers/wordCounter.test.js",
          "frontend/src/helpers/readingTime.test.js"
        ],
        steps: ["新增字数统计工具", "在 Article 中展示阅读信息"],
        outOfScope: ["后端变更"],
        verifyCommands: [{ command: "npm run test", required: true }],
        risks: []
      },
      dsl: {
        ...articleDsl,
        intent: "frontend.display_derived_field",
        fields: [{ name: "wordCount", source: "derived:Article.body" }],
        acceptanceCriteria: ["正文下方展示字数"]
      },
      contextManifest: contextManifestFor([
        "frontend/src/routes/Article/Article.jsx",
        "frontend/src/helpers/wordCounter.js",
        "frontend/src/helpers/wordCounter.test.js",
        "frontend/src/helpers/readingTime.test.js"
      ])
    });

    expect(result.issues.map((issue) => issue.code)).not.toContain("missing_behavior_test_evidence");
  });

  it("allows an explicit test-infrastructure exemption when the plan records the checked entrypoints", () => {
    const result = validateVelaPlanQuality({
      plan: {
        schemaVersion: "vela.plan.v1",
        goal: "在文章详情页展示最后编辑时间",
        files: ["frontend/src/components/ArticleMeta/ArticleMeta.jsx", "frontend/src/helpers/timeAgo.js"],
        steps: ["新增 timeAgo 工具", "在 ArticleMeta 中展示最后编辑时间"],
        outOfScope: ["后端变更"],
        verifyCommands: [{ command: "npm run test", required: true }],
        risks: ["测试基础设施豁免：检查了 frontend/package.json，当前没有可运行的组件测试入口，用 npm run test 做现有回归。"]
      },
      dsl: {
        ...articleDsl,
        intent: "frontend.display_existing_api_field",
        fields: [{ name: "updatedAt", source: "Article.updatedAt" }],
        acceptanceCriteria: ["文章详情页展示最后编辑时间"]
      },
      contextManifest: contextManifestFor(["frontend/src/components/ArticleMeta/ArticleMeta.jsx", "frontend/src/helpers/timeAgo.js"])
    });

    expect(result).toEqual({ status: "passed", issues: [] });
  });

  it("rejects plan-ready artifacts that include unconfirmed product assumptions", () => {
    const result = validateVelaPlanQuality({
      plan: {
        schemaVersion: "vela.plan.v1",
        goal: "在文章详情页展示最后编辑时间",
        files: ["frontend/src/components/ArticleMeta/ArticleMeta.jsx"],
        steps: ["当 updatedAt 与 createdAt 时间差大于某个合理阈值（比如 1 小时）时展示提示", "新增或更新行为测试覆盖展示阈值"],
        outOfScope: ["后端变更"],
        verifyCommands: [{ command: "npm run test", required: true }],
        risks: []
      },
      dsl: {
        ...articleDsl,
        intent: "frontend.display_existing_api_field",
        fields: [{ name: "updatedAt", source: "Article.updatedAt" }],
        acceptanceCriteria: ["文章详情页展示最后编辑时间"]
      },
      contextManifest: contextManifestFor(["frontend/src/components/ArticleMeta/ArticleMeta.jsx"])
    });

    expect(result.status).toBe("failed");
    expect(result.issues.map((issue) => issue.code)).toContain("unconfirmed_product_assumption");
  });

  it("rejects plans when any target file lacks selected context evidence", () => {
    const result = validateVelaPlanQuality({
      plan: {
        schemaVersion: "vela.plan.v1",
        goal: "展示字数统计和阅读时间",
        files: ["frontend/src/routes/Article/Article.jsx", "frontend/src/routes/Profile/Profile.jsx"],
        steps: ["修改 Article 详情组件", "修改 Profile 页面"],
        outOfScope: [],
        verifyCommands: [{ command: "npm run test", required: true }],
        risks: []
      },
      dsl: articleDsl,
      contextManifest: contextManifestFor(["frontend/src/routes/Article/Article.jsx"])
    });

    expect(result.status).toBe("failed");
    expect(result.issues.map((issue) => issue.code)).toContain("missing_context_evidence");
  });
});

function contextManifestFor(files: string[]) {
  return {
    schemaVersion: "vela.context.v1" as const,
    repo: "conduit",
    baseSha: "base",
    files: files.map((path) => ({
      path,
      role: "target",
      reason: "test context evidence",
      sha: "sha",
      selectedBy: "skill:frontend-display-derived-field",
      confidence: 0.9
    })),
    rejectedCandidates: [],
    missingEvidence: [],
    unknowns: []
  };
}

function taskRuntimeBinding(input: { worktreePath: string; sessionId: string }): TaskRuntimeBinding {
  return {
    schemaVersion: "vela.runtime_binding.v1",
    id: "runtime-1",
    taskId: "task-1",
    worktree: {
      id: "worktree-1",
      path: input.worktreePath,
      branch: "vela/task-1",
      baseSha: "base"
    },
    runtime: {
      kind: "opencode",
      status: "executing",
      ownership: "managed",
      primarySessionRef: { provider: "opencode", rawId: input.sessionId, serverUrl: "http://opencode.test" },
      currentExecutionRunId: "execution-1"
    },
    createdAt: "2026-05-29T00:00:00.000Z",
    updatedAt: "2026-05-29T00:00:00.000Z"
  };
}

function createConduitWorktreeFixture(): string {
  const root = mkdtempSync(join(tmpdir(), "vela-planning-fixture-"));
  const files = {
    "frontend/src/routes/Article/Article.jsx": "export default function Article(){return article.body;}\n",
    "frontend/src/components/ArticleMeta/ArticleMeta.jsx": "export function ArticleMeta(){return null;}\n",
    "frontend/src/components/ArticleTags/ArticleTags.jsx": "export function ArticleTags(){return null;}\n",
    "frontend/src/components/ArticleAuthorButtons/ArticleAuthorButtons.jsx": "export function ArticleAuthorButtons(){return null;}\n"
  };
  for (const [path, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), contents);
  }
  git(root, "init");
  git(root, "config", "user.email", "vela@example.test");
  git(root, "config", "user.name", "Vela Test");
  git(root, "add", ".");
  git(root, "commit", "-m", "initial");
  return root;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
