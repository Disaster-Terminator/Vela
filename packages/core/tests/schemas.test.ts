import { describe, expect, it } from "vitest";
import {
  ArtifactKindSchema,
  ChangeArtifactSchema,
  DEFAULT_VELA_LIVE_RUN_ROOT,
  DEFAULT_VELA_OPENCODE_PROFILE_ROOT,
  DEFAULT_VELA_RUNTIME_ROOT,
  DEFAULT_VELA_TASK_ARTIFACT_ROOT,
  DEFAULT_VELA_TASK_WORKTREE_ROOT,
  PrArtifactSchema,
  PrHandoffArtifactSchema,
  RuntimeTimelineItemSchema,
  RequirementArtifactSchema,
  RequirementBoundaryClaimsSchema,
  TaskEventSchema,
  TaskRuntimeBindingSchema,
  TaskSchema,
  TaskStateSchema,
  TaskStageSchema,
  VelaPlanSummarySchema,
  buildVelaArtifactWorkspace,
  defaultVelaPathSemantics,
  runtimeTimelineFromEvents,
  VerifyReportSchema
} from "../src/index.js";

describe("P0 core schemas", () => {
  it("defines Vela path semantics without overloading one .vela root", () => {
    expect(defaultVelaPathSemantics()).toEqual({
      velaRuntimeRoot: DEFAULT_VELA_RUNTIME_ROOT,
      taskWorktreeRoot: DEFAULT_VELA_TASK_WORKTREE_ROOT,
      taskArtifactRoot: DEFAULT_VELA_TASK_ARTIFACT_ROOT,
      opencodeProfileRoot: DEFAULT_VELA_OPENCODE_PROFILE_ROOT,
      liveRunRoot: DEFAULT_VELA_LIVE_RUN_ROOT
    });
    expect(DEFAULT_VELA_RUNTIME_ROOT).toBe(".vela/runtime");
    expect(DEFAULT_VELA_TASK_WORKTREE_ROOT).toBe(".vela-worktrees");
    expect(DEFAULT_VELA_TASK_ARTIFACT_ROOT).toBe(".vela");
    expect(DEFAULT_VELA_OPENCODE_PROFILE_ROOT).toBe(".opencode/vela");
    expect(DEFAULT_VELA_LIVE_RUN_ROOT).toBe(".vela-live-runs");
    expect(buildVelaArtifactWorkspace("task-1")).toEqual({
      root: ".vela",
      files: { plan: ".vela/plan.md", pr: ".vela/pr.md", skillProposal: ".vela/skill-proposal.md" }
    });
  });

  it("locks task stages and artifact kinds to the OpenCode workflow reset", () => {
    expect(TaskStageSchema.options).toEqual([
      "created",
      "planning",
      "waiting_question",
      "plan_ready",
      "executing",
      "waiting_permission",
      "verifying",
      "verified",
      "needs_repair",
      "pr_ready",
      "pr_created",
      "failed",
      "cancelled"
    ]);

    expect(ArtifactKindSchema.options).toEqual([
      "plan",
      "execution_run",
      "change_summary",
      "verify_report",
      "pr_handoff",
      "pr_artifact"
    ]);
  });

  it("accepts requirement boundary claims as explicit workflow obligations", () => {
    const claims = RequirementBoundaryClaimsSchema.parse([
      {
        id: "backend_api:1",
        kind: "backend_api",
        text: "后端保证 update 会刷新 updatedAt 字段",
        source: "user",
        strength: "must",
        evidenceSpan: "后端保证 update 会刷新该字段"
      },
      {
        id: "test_required:1",
        kind: "test_required",
        text: "补充测试",
        source: "user",
        strength: "must"
      }
    ]);

    expect(claims.map((claim) => claim.kind)).toEqual(["backend_api", "test_required"]);
  });

  it("accepts a slot-resolved requirement artifact", () => {
    expect(
      RequirementArtifactSchema.parse({
        schemaVersion: "vela.requirement.v1",
        rawRequirement: "文章详情页展示字数统计和预计阅读时间",
        clarificationQuestions: ["展示在正文下方可以吗？"],
        clarificationAnswers: [{ slot: "placement", value: "正文下方" }],
        summary: "在文章详情页正文下方展示字数和预计阅读时间。",
        inScope: ["计算 Article.body 的字数", "展示预计阅读时间"],
        outOfScope: ["不修改后端", "不持久化字段"],
        acceptanceCriteria: ["正文为空时不破版"]
      }).summary
    ).toContain("文章详情页");
  });

  it("accepts structured clarification questions with options", () => {
    const parsed = RequirementArtifactSchema.parse({
      schemaVersion: "vela.requirement.v1",
      rawRequirement: "文章详情页展示字数统计和预计阅读时间",
      clarificationQuestions: [
        {
          slot: "placement",
          header: "展示位置",
          question: "派生信息应该展示在页面的哪个位置？",
          options: [{ label: "正文下方", description: "推荐默认值" }],
          multiple: false,
          custom: true
        }
      ],
      clarificationAnswers: [],
      summary: "在文章详情页正文下方展示字数和预计阅读时间。",
      inScope: ["计算 Article.body 的字数"],
      outOfScope: ["不修改后端"],
      acceptanceCriteria: ["正文为空时不破版"]
    });

    expect(parsed.clarificationQuestions[0]).toMatchObject({
      slot: "placement",
      options: [{ label: "正文下方", description: "推荐默认值" }]
    });
  });

  it("accepts current task plan summary projections", () => {
    expect(
      VelaPlanSummarySchema.parse({
        taskId: "task-1",
        path: ".vela/plan.md",
        ready: true,
        goal: "在文章详情页展示字数和预计阅读时间",
        blockers: [],
        verifyCommands: ["npm run test"]
      }).ready
    ).toBe(true);

    expect(
      VelaPlanSummarySchema.parse({
        taskId: "task-2",
        path: ".vela/plan.md",
        ready: false,
        blockers: ["需要确认展示位置"]
      }).verifyCommands
    ).toEqual([]);
  });

  it("validates task and event envelopes", () => {
    expect(
      TaskSchema.parse({
        id: "task-1",
        title: "Article word count",
        stage: "created",
        createdAt: "2026-05-21T00:00:00.000Z",
        updatedAt: "2026-05-21T00:00:00.000Z"
      }).stage
    ).toBe("created");

    expect(
      TaskStateSchema.parse({
        taskId: "task-1",
        stage: "created",
        artifacts: {}
      }).taskId
    ).toBe("task-1");

    expect(
      TaskEventSchema.parse({
        id: "event-1",
        taskId: "task-1",
        type: "artifact_recorded",
        stage: "plan_ready",
        createdAt: "2026-05-21T00:00:00.000Z",
        payload: { artifactKind: "plan", artifactId: "artifact-plan" }
      }).type
    ).toBe("artifact_recorded");

    expect(
      TaskEventSchema.parse({
        id: "event-skill",
        taskId: "task-1",
        type: "skill_proposal_promoted",
        stage: "pr_ready",
        createdAt: "2026-05-21T00:00:00.000Z",
        payload: { sourcePath: ".vela/skill-proposal.md", path: "/repo/delivery-skills/example.md" }
      }).type
    ).toBe("skill_proposal_promoted");
  });

  it("projects runtime events into a product timeline instead of raw log text", () => {
    const events = [
      TaskEventSchema.parse({
        id: "event-assistant",
        taskId: "task-1",
        type: "runtime_event",
        stage: "executing",
        createdAt: "2026-05-27T00:00:00.000Z",
        payload: {
          subtype: "transcript.assistant",
          opencodeEventType: "message.part.updated",
          message: "I will update TagButton.jsx to highlight the first five tags."
        }
      }),
      TaskEventSchema.parse({
        id: "event-internal-prompt",
        taskId: "task-1",
        type: "runtime_event",
        stage: "executing",
        createdAt: "2026-05-27T00:00:00.500Z",
        payload: {
          subtype: "transcript.assistant",
          opencodeEventType: "message.part.updated",
          message: "You are executing a Vela PM-to-PR task in the configured git worktree.\n\nExecution contract: {...}\n\nDelivery plan: {...}"
        }
      }),
      TaskEventSchema.parse({
        id: "event-shell",
        taskId: "task-1",
        type: "runtime_event",
        stage: "executing",
        createdAt: "2026-05-27T00:00:01.000Z",
        payload: {
          subtype: "runtime.tool.completed",
          opencodeEventType: "message.part.updated",
          tool: "bash",
          toolCallId: "call-build",
          title: "npm run build -w frontend",
          command: "cd /home/raystorm/projects/Vela/.vela-worktrees/task-1 && npm run build -w frontend",
          filePath: "/home/raystorm/projects/Vela/.vela-worktrees/task-1/frontend/src/Profile.jsx",
          input: {
            command: "cd /home/raystorm/projects/Vela/.vela-worktrees/task-1 && npm run build -w frontend",
            filePath: "/home/raystorm/projects/Vela/.vela-worktrees/task-1/frontend/src/Profile.jsx"
          },
          structured: { exitCode: 0, stdout: "built" },
          content: [{ type: "text", text: "built" }],
          status: "completed"
        }
      }),
      TaskEventSchema.parse({
        id: "event-internal-file",
        taskId: "task-1",
        type: "runtime_event",
        stage: "executing",
        createdAt: "2026-05-27T00:00:01.500Z",
        payload: {
          subtype: "runtime.tool.completed",
          opencodeEventType: "message.part.updated",
          tool: "read",
          title: "/home/raystorm/projects/Vela/.vela-worktrees/task-1/frontend/src/Profile.jsx",
          filePath: "/tmp/provider-internal/output.txt",
          status: "completed"
        }
      }),
      TaskEventSchema.parse({
        id: "event-status",
        taskId: "task-1",
        type: "runtime_event",
        stage: "executing",
        createdAt: "2026-05-27T00:00:02.000Z",
        payload: {
          subtype: "runtime.session.status",
          opencodeEventType: "session.status",
          status: "idle"
        }
      }),
      TaskEventSchema.parse({
        id: "event-permission",
        taskId: "task-1",
        type: "permission_requested",
        stage: "waiting_permission",
        createdAt: "2026-05-27T00:00:03.000Z",
        payload: {
          title: "Approve shell command",
          command: "rm -rf dist",
          risk: "Deletes build output"
        }
      }),
      TaskEventSchema.parse({
        id: "event-verify",
        taskId: "task-1",
        type: "verification_completed",
        stage: "verifying",
        createdAt: "2026-05-27T00:00:04.000Z",
        payload: { status: "passed", artifactId: "artifact-verify" }
      })
    ];

    const timeline = runtimeTimelineFromEvents(events);

    expect(timeline).toEqual([
      expect.objectContaining({
        id: "event-assistant",
        kind: "assistant_message",
        title: "Agent",
        body: "I will update TagButton.jsx to highlight the first five tags."
      }),
      expect.objectContaining({
        id: "event-shell",
        kind: "tool",
        title: "npm run build -w frontend",
        operationKey: expect.stringMatching(/^tool-/),
        tool: "bash",
        command: "npm run build -w frontend",
        filePath: "frontend/src/Profile.jsx",
        input: {
          command: "npm run build -w frontend",
          filePath: "frontend/src/Profile.jsx"
        },
        structured: { exitCode: 0, stdout: "built" },
        content: [{ type: "text", text: "built" }],
        status: "completed"
      }),
      expect.objectContaining({
        id: "event-internal-file",
        kind: "tool",
        title: "frontend/src/Profile.jsx",
        tool: "read",
        filePath: undefined,
        status: "completed"
      }),
      expect.objectContaining({
        id: "event-permission",
        kind: "permission",
        title: "Approve shell command",
        command: "rm -rf dist",
        body: "Deletes build output",
        status: "pending"
      }),
      expect.objectContaining({
        id: "event-verify",
        kind: "verification",
        title: "Verification passed",
        status: "passed"
      })
    ]);
    expect(JSON.stringify(timeline)).not.toContain("message.part.updated");
    expect(JSON.stringify(timeline)).not.toContain("call-build");
    expect(JSON.stringify(timeline)).not.toContain("You are executing a Vela PM-to-PR task");
    expect(JSON.stringify(timeline)).not.toContain("Execution contract");
    expect(JSON.stringify(timeline)).not.toContain("/home/raystorm/projects/Vela/.vela-worktrees/task-1");
    expect(timeline.every((item) => RuntimeTimelineItemSchema.safeParse(item).success)).toBe(true);
  });

  it("validates task runtime binding without exposing OpenCode ids as product ids", () => {
    const binding = TaskRuntimeBindingSchema.parse({
      schemaVersion: "vela.runtime_binding.v1",
      id: "runtime-1",
      taskId: "task-1",
      worktree: {
        id: "worktree-1",
        path: ".vela-worktrees/task-1",
        branch: "vela/task-1",
        baseSha: "abc123"
      },
      runtime: {
        kind: "opencode",
        status: "ready",
        ownership: "managed",
        serverProcessRef: {
          provider: "opencode-server",
          rawId: "pid:1234",
          serverUrl: "http://127.0.0.1:4096"
        },
        primarySessionRef: {
          provider: "opencode",
          rawId: "ses_primary",
          serverUrl: "http://127.0.0.1:4096"
        },
        currentExecutionRunId: "execution-1",
        activeMessageRef: {
          provider: "opencode",
          rawId: "msg_1"
        }
      },
      createdAt: "2026-05-21T00:00:00.000Z",
      updatedAt: "2026-05-21T00:00:00.000Z"
    });

    expect(binding.id).toBe("runtime-1");
    expect(binding.runtime.primarySessionRef.rawId).toBe("ses_primary");
    expect(binding.runtime.currentExecutionRunId).toBe("execution-1");
    expect(binding.runtime.serverProcessRef?.rawId).toBe("pid:1234");
    expect(TaskRuntimeBindingSchema.safeParse({ ...binding, id: "ses_primary" }).success).toBe(false);
    expect(
      TaskRuntimeBindingSchema.safeParse({
        ...binding,
        runtime: { ...binding.runtime, ownership: "managed", serverProcessRef: undefined }
      }).success
    ).toBe(false);
  });

  it("validates change, verify, and PR records", () => {
    expect(
      ChangeArtifactSchema.parse({
        schemaVersion: "vela.change.v1",
        baseSha: "base",
        headSha: "head",
        filesChanged: [{ path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" }],
        diffSummary: "Adds derived reading metadata.",
        patch: "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx",
        forbiddenFilesTouched: [],
        riskFlags: [],
        auditStatus: "passed"
      }).auditStatus
    ).toBe("passed");

    expect(
      VerifyReportSchema.parse({
        schemaVersion: "vela.verify.v1",
        commands: [
          { command: "npm run test", cwd: ".vela-worktrees/task-1", exitCode: 0, durationMs: 1200, status: "passed" },
          {
            command: "npm run lint",
            cwd: ".vela-worktrees/task-1",
            exitCode: null,
            durationMs: 0,
            status: "not_configured",
            failedReason: "No lint script in package.json"
          }
        ],
        status: "passed"
      }).commands[1]?.status
    ).toBe("not_configured");

    expect(
      PrHandoffArtifactSchema.parse({
        schemaVersion: "vela.pr_handoff.v1",
        taskId: "task-1",
        title: "实现文章阅读信息",
        body: "## 概要\n- 增加文章阅读信息\n\n## 验证\n- npm run test 通过",
        baseBranch: "main",
        headBranch: "vela/task-1-word-count",
        commitSha: "head",
        verificationSummary: "npm run test 通过"
      }).title
    ).toBe("实现文章阅读信息");

    expect(
      PrHandoffArtifactSchema.parse({
        schemaVersion: "vela.pr_handoff.v2",
        taskId: "task-1",
        prTitle: "feat(article): display reading metadata",
        prBody: "## Summary\n- Add article reading metadata\n\n## Tests\n- npm run test",
        handoffMarkdown: "# PR handoff\n\n## Title\nfeat(article): display reading metadata",
        baseBranch: "main",
        headBranch: "vela/task-1-word-count",
        commitSha: "head",
        verificationSummary: "npm run test"
      }).schemaVersion
    ).toBe("vela.pr_handoff.v2");

    expect(
      PrHandoffArtifactSchema.safeParse({
        schemaVersion: "vela.pr_handoff.v1",
        taskId: "task-1",
        title: "实现文章阅读信息",
        body: "## 概要\n- 增加文章阅读信息\n\n## 验证\n- npm run test 通过",
        headBranch: "vela/task-1-word-count",
        verificationSummary: "npm run test 通过"
      }).success
    ).toBe(false);

    expect(
      PrArtifactSchema.parse({
        schemaVersion: "vela.pr.v1",
        provider: "github",
        owner: "Disaster-Terminator",
        repo: "conduit-realworld-example-app",
        branch: "vela/task-1-word-count",
        commitSha: "commit",
        url: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/1",
        status: "created"
      }).status
    ).toBe("created");
  });
});
