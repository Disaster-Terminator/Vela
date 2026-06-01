import { describe, expect, it } from "vitest";
import {
  ArtifactKindSchema,
  ChangeArtifactSchema,
  ContextManifestSchema,
  DeliveryPlanSchema,
  ExecutionContractSchema,
  PrArtifactSchema,
  RuntimeTimelineItemSchema,
  RequirementArtifactSchema,
  RequirementBoundaryClaimsSchema,
  RequirementDslSchema,
  SkillMatchArtifactSchema,
  TaskEventSchema,
  TaskRuntimeBindingSchema,
  TaskSchema,
  TaskStateSchema,
  TaskStageSchema,
  runtimeTimelineFromEvents,
  VerifyReportSchema
} from "../src/index.js";

describe("P0 core schemas", () => {
  it("locks the task stages and artifact kinds from the frozen design", () => {
    expect(TaskStageSchema.options).toContain("diff_ready");
    expect(TaskStageSchema.options).toContain("needs_repair");
    expect(TaskStageSchema.options).toContain("needs_plan_revision");
    expect(TaskStageSchema.options).toContain("pr_created");

    expect(ArtifactKindSchema.options).toEqual([
      "requirement",
      "requirement_boundary_claims",
      "dsl",
      "skill_match",
      "context_manifest",
      "delivery_plan",
      "opencode_execution",
      "change_artifact",
      "verify_report",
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

  it("requires semi-strong DSL fields for policy and verification", () => {
    const validDsl = {
      schemaVersion: "vela.dsl.v1",
      intent: "frontend.display_derived_field",
      entity: "Article",
      layers: ["frontend"],
      surfaces: [{ kind: "article_detail", route: "/article/:slug", componentHint: "Article" }],
      fields: [
        { name: "wordCount", source: "derived:Article.body" },
        { name: "readingMinutes", source: "derived:Article.body" }
      ],
      constraints: { backendChange: false, persistence: false, fakeDataAllowed: false },
      acceptanceCriteria: ["正文下方展示字数"],
      verify: { commands: [{ command: "npm run test", required: false }, { command: "npm run build -w frontend", required: true }] }
    };

    expect(RequirementDslSchema.safeParse(validDsl).success).toBe(true);
    expect(RequirementDslSchema.safeParse({ ...validDsl, constraints: undefined }).success).toBe(false);
  });

  it("captures selected and rejected context evidence", () => {
    const manifest = ContextManifestSchema.parse({
      schemaVersion: "vela.context.v1",
      repo: "conduit",
      baseSha: "abc123",
      files: [
        {
          path: "frontend/src/routes/Article/Article.jsx",
          role: "article_detail",
          reason: "renders Article.body",
          sha: "def456",
          selectedBy: "skill:frontend-display-derived-field",
          confidence: 0.9
        }
      ],
      rejectedCandidates: [{ path: "backend/controllers/articles.js", reason: "backendChange=false" }],
      missingEvidence: [],
      unknowns: []
    });

    expect(manifest.files[0]?.path).toContain("Article.jsx");
    expect(ContextManifestSchema.safeParse({ ...manifest, files: [] }).success).toBe(false);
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
        stage: "dsl_ready",
        createdAt: "2026-05-21T00:00:00.000Z",
        payload: { artifactKind: "dsl", artifactId: "artifact-dsl" }
      }).type
    ).toBe("artifact_recorded");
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
          command: "cd /home/raystorm/projects/Vela/.vela/worktrees/task-1 && npm run build -w frontend",
          filePath: "/home/raystorm/projects/Vela/.vela/worktrees/task-1/frontend/src/Profile.jsx",
          input: {
            command: "cd /home/raystorm/projects/Vela/.vela/worktrees/task-1 && npm run build -w frontend",
            filePath: "/home/raystorm/projects/Vela/.vela/worktrees/task-1/frontend/src/Profile.jsx"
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
          title: "/home/raystorm/projects/Vela/.vela/worktrees/task-1/frontend/src/Profile.jsx",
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
    expect(JSON.stringify(timeline)).not.toContain("/home/raystorm/projects/Vela/.vela/worktrees/task-1");
    expect(timeline.every((item) => RuntimeTimelineItemSchema.safeParse(item).success)).toBe(true);
  });

  it("validates task runtime binding without exposing OpenCode ids as product ids", () => {
    const binding = TaskRuntimeBindingSchema.parse({
      schemaVersion: "vela.runtime_binding.v1",
      id: "runtime-1",
      taskId: "task-1",
      worktree: {
        id: "worktree-1",
        path: ".vela/worktrees/task-1",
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

  it("validates skill match and delivery plan artifacts", () => {
    expect(
      SkillMatchArtifactSchema.parse({
        schemaVersion: "vela.skill_match.v1",
        skillId: "frontend-display-derived-field",
        skillName: "Frontend display derived field",
        confidence: 0.92,
        matchedIntents: ["frontend.display_derived_field"],
        matchedEntities: ["Article"]
      }).skillId
    ).toBe("frontend-display-derived-field");

    expect(
      DeliveryPlanSchema.parse({
        schemaVersion: "vela.plan.v1",
        goal: "Display word count and reading minutes below the article body.",
        files: ["frontend/src/routes/Article/Article.jsx"],
        steps: ["Add a local word counter helper", "Render metadata below the body"],
        outOfScope: ["No backend changes"],
        verifyCommands: [{ command: "npm run test", required: false }],
        risks: ["Article.body may be empty"]
      }).steps
    ).toHaveLength(2);
  });

  it("validates execution, change, verify, and PR artifacts", () => {
    expect(
      ExecutionContractSchema.safeParse({
        schemaVersion: "vela.execution.v1",
        taskId: "task-1",
        worktreePath: ".vela/worktrees/task-1",
        requirementArtifactId: "artifact-requirement",
        dslArtifactId: "artifact-dsl",
        contextManifestArtifactId: "artifact-context",
        planArtifactId: "artifact-plan",
        skillPolicy: {
          allowedFileGlobs: ["frontend/src/**"],
          forbiddenFileGlobs: ["backend/**"],
          maxFilesChanged: 4
        },
        instructions: "Implement only the approved plan."
      }).success
    ).toBe(false);

    expect(
      ExecutionContractSchema.parse({
        schemaVersion: "vela.execution.v1",
        taskId: "task-1",
        worktreePath: ".vela/worktrees/task-1",
        runtime: {
          kind: "opencode",
          bindingId: "runtime-1",
          worktreeId: "worktree-1",
          executionRunId: "execution-1",
          primarySessionRef: { provider: "opencode", rawId: "ses_primary", serverUrl: "http://127.0.0.1:4097" }
        },
        runtimePolicy: {
          permissionMode: "accept_edits_with_escalation",
          subagentPolicy: "disabled",
          eventScope: "primary_session"
        },
        sourceArtifactVersions: {
          requirement: { id: "artifact-requirement", version: 1 },
          dsl: { id: "artifact-dsl", version: 1 },
          contextManifest: { id: "artifact-context", version: 1 },
          plan: { id: "artifact-plan", version: 1 }
        },
        skillContract: { id: "frontend-display-derived-field", hash: "sha256:skill-contract" },
        requirementArtifactId: "artifact-requirement",
        dslArtifactId: "artifact-dsl",
        contextManifestArtifactId: "artifact-context",
        planArtifactId: "artifact-plan",
        executionPolicy: {
          plannedFiles: [
            {
              path: "frontend/src/routes/Article/Article.jsx",
              operation: "modify",
              reason: "Selected by accepted plan."
            }
          ],
          safetyDenyGlobs: [".git/**", "node_modules/**"],
          requiresPlanRevisionWhen: ["touch_outside_planned_files"],
          source: "accepted_plan"
        },
        skillPolicy: {
          plannedFiles: [
            {
              path: "frontend/src/routes/Article/Article.jsx",
              operation: "modify",
              reason: "Selected by accepted plan."
            }
          ],
          safetyDenyGlobs: [".git/**", "node_modules/**"],
          requiresPlanRevisionWhen: ["touch_outside_planned_files"],
          source: "accepted_plan"
        },
        instructions: "Implement only the approved plan."
      }).executionPolicy.source
    ).toBe("accepted_plan");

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
          { command: "npm run test", cwd: ".vela/worktrees/task-1", exitCode: 0, durationMs: 1200, status: "passed" },
          {
            command: "npm run lint",
            cwd: ".vela/worktrees/task-1",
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
