import { describe, expect, it } from "vitest";
import {
  renderHomePage,
  renderTaskPage,
  applyTaskEventToSnapshot,
  questionWizardInitialState,
  questionWizardManualAnswerState,
  questionWizardNextState,
  questionWizardSubmitBody,
  taskPageViewModelFromSnapshot,
  velaApiEndpointsForTask,
  type TaskPageViewModel
} from "../src/index.js";

describe("Codex-like Vela web shell", () => {
  it("renders a home page with a single requirement input that posts to Vela API", () => {
    const html = renderHomePage();

    expect(html).toContain("textarea");
    expect(html).toContain("/api/tasks");
    expect(html).not.toContain("opencode");
    expect(html).not.toContain("GITHUB_TOKEN");
  });

  it("renders task transcript, steering controls, side panel tabs, and PR control using Vela DTOs", () => {
    const model: TaskPageViewModel = {
      task: { id: "task-1", title: "Add word count", stage: "verified" },
      transcript: [
        { id: "event-1", role: "user", text: "文章详情页新增字数统计" },
        { id: "event-2", role: "system", text: "Skill matched: frontend-display-derived-field" }
      ],
      artifacts: [
        { id: "artifact-1", kind: "requirement", status: "current" },
        { id: "artifact-2", kind: "dsl", status: "current" },
        { id: "artifact-3", kind: "skill_match", status: "current" }
      ],
      permissions: [],
      controls: { canAcceptPlan: true, canRun: true, canStop: true, canVerify: true, canRetry: true, canCreatePr: true },
      pr: { status: "ready", url: null },
      sidePanel: {
        open: true,
        activeTab: "diff",
        filesChanged: ["frontend/src/routes/Article/Article.jsx"],
        unifiedDiff: "+ <span>{wordCount}</span>",
        logLines: ["executing prompt_async", "verification_completed passed"],
        runtimeTimeline: [
          {
            id: "timeline-verify",
            kind: "verification",
            title: "Verification passed",
            status: "passed",
            stage: "verifying",
            createdAt: "2026-05-26T00:00:00.000Z"
          }
        ]
      }
    };

    const html = renderTaskPage(model);

    expect(html).toContain("请求更改或提出问题");
    expect(html).toContain("已验证");
    expect(html).not.toContain(">verified<");
    expect(html).toContain("data-action=\"stop\"");
    expect(html).toContain("data-composer-primary-action=\"true\"");
    expect(html).toContain("data-primary-action-empty=\"stop\"");
    expect(html).toContain("data-primary-action-draft=\"send\"");
    expect(html.match(/data-action=\"stop\"/g)).toHaveLength(1);
    expect(html).not.toContain("data-api-endpoint=\"/api/tasks/task-1/run\"");
    expect(html).toContain("data-api-endpoint=\"/api/tasks/task-1/messages\"");
    expect(html).toContain("data-api-endpoint=\"/api/tasks/task-1/abort\"");
    expect(html).toContain("data-action=\"verify\"");
    expect(html).toContain("data-api-endpoint=\"/api/tasks/task-1/plan/accept\"");
    expect(html).toContain("data-api-endpoint=\"/api/tasks/task-1/verify\"");
    expect(html).toContain("data-api-endpoint=\"/api/tasks/task-1/retry\"");
    expect(html).toContain("data-action=\"create-pr\"");
    expect(html).toContain("data-api-endpoint=\"/api/tasks/task-1/pr\"");
    expect(html).toContain("data-panel-tab=\"diff\"");
    expect(html).toContain("data-api-endpoint=\"/api/tasks/task-1/diff\"");
    expect(html).toContain("data-panel-tab=\"logs\"");
    expect(html).toContain("data-api-endpoint=\"/api/tasks/task-1/logs\"");
    expect(html).toContain("frontend/src/routes/Article/Article.jsx");
    expect(html).toContain("+ &lt;span&gt;{wordCount}&lt;/span&gt;");
    expect(html).toContain("data-panel-content=\"diff\"");
    expect(html).not.toContain("data-panel-content=\"logs\"");
    expect(html).not.toContain("http://127.0.0.1:4096");
    expect(html).not.toContain("GITHUB_TOKEN");
  });

  it("renders static logs only when the logs review tab is active", () => {
    const model: TaskPageViewModel = {
      task: { id: "task-1", title: "Add word count", stage: "failed" },
      transcript: [{ id: "event-1", role: "user", text: "文章详情页新增字数统计" }],
      artifacts: [],
      permissions: [],
      controls: { canAcceptPlan: false, canRun: false, canStop: false, canVerify: false, canRetry: true, canCreatePr: false },
      pr: { status: "not_ready", url: null },
      sidePanel: {
        open: true,
        activeTab: "logs",
        filesChanged: ["frontend/src/routes/Article/Article.jsx"],
        unifiedDiff: "+ <span>{wordCount}</span>",
        logLines: ["verification_completed passed"],
        runtimeTimeline: [
          {
            id: "timeline-verify",
            kind: "verification",
            title: "Verification passed",
            status: "passed",
            stage: "verifying",
            createdAt: "2026-05-26T00:00:00.000Z"
          }
        ]
      }
    };

    const html = renderTaskPage(model);

    expect(html).toContain("data-panel-content=\"logs\"");
    expect(html).toContain("data-runtime-operation-kind=\"verification\"");
    expect(html).toContain("Verification passed");
    expect(html).toContain("通过");
    expect(html).not.toContain("<small>passed</small>");
    expect(html).not.toContain("data-panel-content=\"diff\"");
    expect(html).not.toContain("data-log-group=");
  });

  it("renders planning and file evidence before execution completes", () => {
    const model: TaskPageViewModel = {
      task: { id: "task-1", title: "Add word count", stage: "waiting_user" },
      transcript: [{ id: "event-1", role: "user", text: "文章详情页新增字数统计，正文下方展示" }],
      artifacts: [
        { id: "artifact-context", kind: "context_manifest", status: "current" },
        { id: "artifact-plan", kind: "delivery_plan", status: "current" }
      ],
      plan: {
        goal: "文章详情页新增字数统计",
        files: ["frontend/src/routes/Article/Article.jsx"],
        steps: ["在 Article 详情页派生并展示字数"],
        verifyCommands: ["npm run build -w frontend"],
        risks: []
      },
      evidence: {
        contextFiles: [
          {
            path: "frontend/src/routes/Article/Article.jsx",
            role: "article_detail",
            reason: "Article.body 渲染入口",
            confidence: 0.92
          }
        ],
        plannedFiles: ["frontend/src/routes/Article/Article.jsx"],
        changedFiles: []
      },
      permissions: [],
      controls: { canAcceptPlan: true, canRun: false, canStop: false, canVerify: false, canRetry: false, canCreatePr: false },
      pr: { status: "not_ready", url: null },
      sidePanel: {
        open: false,
        activeTab: "logs",
        filesChanged: [],
        unifiedDiff: "",
        logLines: [],
        runtimeTimeline: []
      }
    };

    const html = renderTaskPage(model);

    expect(html).toContain("data-evidence-summary");
    expect(html).toContain("我检查了");
    expect(html).toContain("计划涉及");
    expect(html).toContain("frontend/src/routes/Article/Article.jsx");
    expect(html).toContain("Article.body 渲染入口");
    expect(html).not.toContain("data-panel-content=\"diff\"");
  });

  it("exposes only Vela API endpoints for the product run loop", () => {
    const endpoints = velaApiEndpointsForTask("task-1");

    expect(endpoints).toEqual({
      snapshot: "/api/tasks/task-1/snapshot",
      stream: "/api/tasks/task-1/stream",
      messages: "/api/tasks/task-1/messages",
      clarifications: "/api/tasks/task-1/clarifications",
      questions: "/api/tasks/task-1/questions",
      acceptPlan: "/api/tasks/task-1/plan/accept",
      run: "/api/tasks/task-1/run",
      stop: "/api/tasks/task-1/abort",
      retry: "/api/tasks/task-1/retry",
      verify: "/api/tasks/task-1/verify",
      createPr: "/api/tasks/task-1/pr",
      permissions: "/api/tasks/task-1/permissions",
      diff: "/api/tasks/task-1/diff",
      logs: "/api/tasks/task-1/logs"
    });
    expect(JSON.stringify(endpoints)).not.toContain("opencode");
    expect(JSON.stringify(endpoints)).not.toContain("4096");
  });

  it("maps the Vela task snapshot DTO into the Codex-like task page model without raw runtime ids", () => {
    const model = taskPageViewModelFromSnapshot({
      task: {
        id: "task-1",
        title: "Add word count",
        stage: "executing",
        createdAt: "2026-05-21T00:00:00.000Z",
        updatedAt: "2026-05-21T00:00:01.000Z"
      },
      artifacts: [{ id: "artifact-1", kind: "dsl", version: 1, status: "current", payload: { hidden: "payload" } }],
      permissions: [{ id: "perm-1", title: "bash", command: "git push", risk: "git push", patterns: ["git push"] }],
      diff: {
        files: ["frontend/src/routes/Article/Article.jsx"],
        unifiedDiff: "modified Article.jsx",
        source: "change_artifact"
      },
      logs: { lines: ["2026-05-21T00:00:01.000Z executing stage_transitioned"] },
      controls: { canRun: true, canStop: true, canVerify: false, canRetry: false, canCreatePr: true },
      pr: { status: "created", url: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/9" },
      events: [
        {
          id: "event-1",
          taskId: "task-1",
          type: "message_received",
          stage: "created",
          createdAt: "2026-05-21T00:00:00.000Z",
          payload: { requirement: "文章详情页新增字数统计" }
        },
        {
          id: "event-2",
          taskId: "task-1",
          type: "stage_transitioned",
          stage: "executing",
          createdAt: "2026-05-21T00:00:01.000Z",
          payload: { reason: "runtime_bound", rawSessionId: "ses_primary_secret" }
        },
        {
          id: "event-3",
          taskId: "task-1",
          type: "artifact_recorded",
          stage: "context_ready",
          createdAt: "2026-05-21T00:00:02.000Z",
          payload: { kind: "context_manifest", selectedFiles: ["frontend/src/routes/Article/Article.jsx"] }
        }
      ],
      runtime: {
        status: "executing",
        worktree: { branch: "vela/task-1" },
        controls: { canSteer: true, canStop: true, canCreatePr: false }
      }
    });

    expect(model.task).toMatchObject({
      id: "task-1",
      title: "Add word count",
      stage: "executing",
      createdAt: "2026-05-21T00:00:00.000Z",
      updatedAt: "2026-05-21T00:00:01.000Z"
    });
    expect(model.controls).toEqual({ canAcceptPlan: false, canRun: true, canStop: true, canVerify: false, canRetry: false, canCreatePr: true });
    expect(model.pr).toEqual({ status: "created", url: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/9" });
    expect(model.permissions[0]?.id).toBe("perm-1");
    expect(model.sidePanel.open).toBe(false);
    expect(model.sidePanel.activeTab).toBe("logs");
    expect(model.sidePanel.filesChanged).toEqual(["frontend/src/routes/Article/Article.jsx"]);
    expect(model.sidePanel.unifiedDiff).toBe("modified Article.jsx");
    expect(model.sidePanel.logLines).toEqual(["2026-05-21T00:00:01.000Z executing stage_transitioned"]);
    expect(model.transcript.map((entry) => entry.text)).toContain("文章详情页新增字数统计");
    expect(model.transcript.map((entry) => entry.text)).toContain("Context evidence: frontend/src/routes/Article/Article.jsx");
    expect(renderTaskPage(model)).toContain("data-runtime-live-log");
    expect(renderTaskPage(model)).not.toContain("data-artifact-gate-card");
    expect(renderTaskPage(model)).not.toContain("Requirement DSL");
    expect(JSON.stringify(model)).not.toContain("ses_primary_secret");
  });

  it("normalizes artifact-shaped plans so terminal task pages do not crash", () => {
    const model = taskPageViewModelFromSnapshot({
      task: {
        id: "task-pr-ready",
        title: "Article drafts",
        stage: "pr_ready",
        createdAt: "2026-06-09T11:01:09.117Z",
        updatedAt: "2026-06-09T11:26:59.261Z"
      },
      artifacts: [],
      events: [
        {
          id: "event-1",
          taskId: "task-pr-ready",
          type: "message_received",
          stage: "created",
          createdAt: "2026-06-09T11:01:09.117Z",
          payload: { requirement: "Article 增加 status 枚举" }
        }
      ],
      plan: {
        schemaVersion: "vela.plan.v1",
        taskId: "task-pr-ready",
        path: ".vela/plan.md",
        ready: true,
        content: "# Plan\n\n## 执行步骤\n\n- [ ] Step 1\n\n## 精确文件清单\n- `backend/models/Article.js`\n\n<!-- vela:plan-ready -->",
        goal: "Plan: Article 增加 status 枚举",
        blockers: [],
        verifyCommands: ["npm test"]
      },
      controls: { canAcceptPlan: false, canRun: false, canStop: false, canVerify: false, canRetry: false, canCreatePr: true },
      runtime: {
        status: "completed",
        worktree: { branch: "vela/task-pr-ready" },
        controls: { canSteer: false, canStop: false, canCreatePr: true }
      },
      pr: { status: "ready", url: null },
      prReadyGate: { ready: true, reasons: [] }
    });

    expect(model.plan).toMatchObject({
      goal: "Plan: Article 增加 status 枚举",
      files: ["backend/models/Article.js"],
      steps: ["Step 1"],
      verifyCommands: ["npm test"],
      risks: []
    });
    expect(() => renderTaskPage(model)).not.toThrow();
  });

  it("projects missing runtime binding as a visible task warning", () => {
    const model = taskPageViewModelFromSnapshot({
      task: {
        id: "task-1",
        title: "Add word count",
        stage: "clarifying",
        createdAt: "2026-05-21T00:00:00.000Z",
        updatedAt: "2026-05-21T00:00:00.000Z"
      },
      artifacts: [],
      events: [],
      controls: { canAcceptPlan: false, canRun: false, canStop: false, canVerify: false, canRetry: false, canCreatePr: false },
      runtime: null
    });

    expect(model.runtimeNotice).toContain("缺少运行时绑定");
  });

  it("projects stale OpenCode profile diagnostics as a visible task warning", () => {
    const model = taskPageViewModelFromSnapshot({
      task: {
        id: "task-1",
        title: "Add cover image",
        stage: "planning",
        createdAt: "2026-05-21T00:00:00.000Z",
        updatedAt: "2026-05-21T00:00:00.000Z"
      },
      artifacts: [],
      events: [],
      controls: { canAcceptPlan: false, canRun: false, canStop: true, canVerify: false, canRetry: false, canCreatePr: false },
      runtime: {
        status: "planning",
        worktree: { branch: "vela/task-1" },
        controls: { canSteer: true, canStop: true, canCreatePr: false },
        profile: {
          status: "stale",
          configExists: true,
          configHash: "abc123def456",
          missingRequiredAgents: ["vela-reviewer", "vela-explorer"],
          promptHashes: { "agents/vela-pilot.md": "def456abc123" }
        }
      }
    });

    expect(model.runtimeNotice).toContain("OpenCode profile 可能未重载");
    expect(model.runtimeNotice).toContain("vela-reviewer");
    expect(model.runtimeNotice).toContain("vela-explorer");
  });

  it("projects PR-ready gate reasons from task snapshots", () => {
    const model = taskPageViewModelFromSnapshot({
      task: {
        id: "task-1",
        title: "Add word count",
        stage: "executing",
        createdAt: "2026-05-21T00:00:00.000Z",
        updatedAt: "2026-05-21T00:00:00.000Z"
      },
      artifacts: [],
      events: [],
      controls: { canAcceptPlan: false, canRun: false, canStop: true, canVerify: false, canRetry: false, canCreatePr: false },
      prReadyGate: {
        ready: false,
        reasons: ["missing_pr_handoff", "verification_missing"]
      },
      runtime: {
        status: "executing",
        worktree: { branch: "vela/task-1" },
        controls: { canSteer: true, canStop: true, canCreatePr: false }
      }
    });

    expect(model.prReadyGate).toEqual({
      ready: false,
      reasons: ["missing_pr_handoff", "verification_missing"]
    });
  });

  it("renders PR-ready snapshots when runtime exists without legacy runtime controls", () => {
    const model = taskPageViewModelFromSnapshot({
      task: {
        id: "task-pr-ready",
        title: "Article 增加草稿状态",
        stage: "pr_ready",
        createdAt: "2026-06-09T00:00:00.000Z",
        updatedAt: "2026-06-09T00:10:00.000Z"
      },
      artifacts: [],
      events: [],
      controls: { canCreatePr: true } as never,
      runtime: {
        status: "completed",
        worktree: { branch: "vela/task-pr-ready" }
      },
      prReadyGate: {
        ready: true,
        reasons: []
      },
      pr: {
        status: "ready",
        url: null,
        title: "feat: 增加文章草稿状态",
        body: "实现草稿状态。",
        headBranch: "vela/task-pr-ready",
        commitSha: "abc123"
      }
    });

    expect(model.controls).toMatchObject({ canStop: false, canCreatePr: true });
    expect(model.pr.status).toBe("ready");
  });

  it("does not render internal DSL fallback diagnostics as task transcript messages", () => {
    const model = taskPageViewModelFromSnapshot({
      task: {
        id: "task-1",
        title: "Add word count",
        stage: "clarifying",
        createdAt: "2026-05-21T00:00:00.000Z",
        updatedAt: "2026-05-21T00:00:01.000Z"
      },
      artifacts: [],
      events: [
        {
          id: "event-1",
          taskId: "task-1",
          type: "message_received",
          stage: "created",
          createdAt: "2026-05-21T00:00:00.000Z",
          payload: { requirement: "文章详情页新增字数统计" }
        },
        {
          id: "event-2",
          taskId: "task-1",
          type: "message_received",
          stage: "created",
          createdAt: "2026-05-21T00:00:00.100Z",
          payload: { message: "DSL fallback: model DSL failed validation: intent: Required" }
        }
      ],
      runtime: null
    });

    expect(model.transcript.map((entry) => entry.text)).toContain("文章详情页新增字数统计");
    expect(JSON.stringify(model.transcript)).not.toContain("DSL fallback");
    expect(model.sidePanel.logLines).toEqual(expect.arrayContaining([expect.stringContaining("DSL fallback")]));
  });

  it("renders early task analysis progress as agent feedback", () => {
    const model = taskPageViewModelFromSnapshot({
      task: {
        id: "task-1",
        title: "Add word count",
        stage: "created",
        createdAt: "2026-05-21T00:00:00.000Z",
        updatedAt: "2026-05-21T00:00:00.000Z"
      },
      artifacts: [],
      events: [
        {
          id: "event-user",
          taskId: "task-1",
          type: "message_received",
          stage: "created",
          createdAt: "2026-05-21T00:00:00.000Z",
          payload: { requirement: "文章详情页新增字数统计" }
        },
        {
          id: "event-progress",
          taskId: "task-1",
          type: "message_received",
          stage: "created",
          createdAt: "2026-05-21T00:00:00.100Z",
          payload: { subtype: "agent_progress", message: "正在理解需求，判断是否需要澄清。" }
        }
      ],
      runtime: null
    });

    expect(model.transcript).toContainEqual(expect.objectContaining({ id: "event-user", role: "user" }));
    expect(model.transcript).toContainEqual(
      expect.objectContaining({ id: "event-progress", role: "assistant", text: "正在理解需求，判断是否需要澄清。" })
    );
  });

  it("applies live runtime events to the task snapshot before view-model projection", () => {
    const snapshot = {
      task: {
        id: "task-1",
        title: "Run tests",
        stage: "executing" as const,
        createdAt: "2026-05-23T00:00:00.000Z",
        updatedAt: "2026-05-23T00:00:00.000Z"
      },
      artifacts: [],
      events: [],
      runtime: null
    };

    const updated = applyTaskEventToSnapshot(snapshot, {
      id: "event-1",
      type: "runtime_event",
      subtype: "runtime.tool.completed",
      opencodeEventType: "session.next.tool.success",
      toolCallId: "call-1",
      tool: "bash",
      command: "pnpm test",
      status: "completed"
    });
    const model = taskPageViewModelFromSnapshot(updated);

    expect(updated.events).toHaveLength(1);
    expect(model.sidePanel.logLines).toEqual(expect.arrayContaining([expect.stringContaining("session.next.tool.success bash pnpm test")]));
  });

  it("keeps raw OpenCode bridge events in logs instead of the main transcript", () => {
    const model = taskPageViewModelFromSnapshot({
      task: {
        id: "task-1",
        title: "Run tests",
        stage: "executing",
        createdAt: "2026-05-23T00:00:00.000Z",
        updatedAt: "2026-05-23T00:00:01.000Z"
      },
      artifacts: [],
      transcript: [
        { id: "server-requirement", role: "user", text: "文章详情页新增字数统计" },
        { id: "server-raw", role: "user", text: "executing message_received" }
      ],
      events: [
        {
          id: "event-requirement",
          taskId: "task-1",
          type: "message_received",
          stage: "created",
          createdAt: "2026-05-23T00:00:00.000Z",
          payload: { requirement: "文章详情页新增字数统计" }
        },
        {
          id: "event-raw",
          taskId: "task-1",
          type: "message_received",
          stage: "executing",
          createdAt: "2026-05-23T00:00:00.100Z",
          payload: { runtimeEvent: "session.idle" }
        },
        {
          id: "event-tool",
          taskId: "task-1",
          type: "runtime_event",
          stage: "executing",
          createdAt: "2026-05-23T00:00:00.200Z",
          payload: {
            subtype: "runtime.tool.completed",
            opencodeEventType: "session.next.tool.success",
            tool: "bash",
            command: "pnpm test",
            status: "completed"
          }
        }
      ],
      runtime: null
    });

    expect(model.transcript.map((entry) => entry.text)).toContain("文章详情页新增字数统计");
    expect(model.transcript.map((entry) => entry.text)).toContain("终端");
    expect(model.transcript.map((entry) => entry.text).join("\n")).not.toContain("pnpm test");
    expect(model.transcript.map((entry) => entry.text).join("\n")).not.toContain("session.next.tool.success");
    expect(model.transcript.map((entry) => entry.text).join("\n")).not.toContain("session.idle");
    expect(model.sidePanel.logLines).toEqual(expect.arrayContaining([expect.stringContaining("executing message_received session.idle")]));
  });

  it("keeps executing runtime events inline instead of opening the logs panel", () => {
    const model = taskPageViewModelFromSnapshot({
      task: {
        id: "task-1",
        title: "Run tests",
        stage: "executing",
        createdAt: "2026-05-23T00:00:00.000Z",
        updatedAt: "2026-05-23T00:00:01.000Z"
      },
      artifacts: [],
      events: [
        {
          id: "event-runtime",
          taskId: "task-1",
          type: "runtime_event",
          stage: "executing",
          createdAt: "2026-05-23T00:00:00.200Z",
          payload: {
            subtype: "runtime.tool.completed",
            opencodeEventType: "session.next.tool.success",
            tool: "bash",
            command: "pnpm test",
            status: "completed"
          }
        }
      ],
      runtime: {
        status: "executing",
        worktree: { branch: "task/task-1" },
        controls: { canSteer: true, canStop: true, canCreatePr: false }
      }
    });

    expect(model.sidePanel.open).toBe(false);
    expect(model.sidePanel.activeTab).toBe("logs");
    expect(renderTaskPage(model)).toContain("终端");
    expect(renderTaskPage(model)).toContain("执行中");
    expect(renderTaskPage(model)).not.toContain(">Shell<");
    expect(renderTaskPage(model)).not.toContain(">executing<");
    expect(renderTaskPage(model)).toContain("pnpm test");
    expect(renderTaskPage(model)).not.toContain("session.next.tool.success");
    expect(renderTaskPage(model)).toContain("data-runtime-live-log");
    expect(renderTaskPage(model)).not.toContain("class=\"side-panel\"");
  });

  it("keeps assistant replies visible while hiding raw thinking events by default", () => {
    const model = taskPageViewModelFromSnapshot({
      task: {
        id: "task-1",
        title: "Run tests",
        stage: "executing",
        createdAt: "2026-05-23T00:00:00.000Z",
        updatedAt: "2026-05-23T00:00:01.000Z"
      },
      artifacts: [],
      events: [
        {
          id: "event-assistant",
          taskId: "task-1",
          type: "runtime_event",
          stage: "executing",
          createdAt: "2026-05-23T00:00:00.100Z",
          payload: {
            subtype: "transcript.assistant",
            message: "I am inspecting the Article route."
          }
        },
        {
          id: "event-thinking",
          taskId: "task-1",
          type: "runtime_event",
          stage: "executing",
          createdAt: "2026-05-23T00:00:00.200Z",
          payload: {
            subtype: "transcript.thinking",
            message: "Need to inspect the rendered component before editing."
          }
        }
      ],
      runtime: null
    });

    expect(model.transcript).toEqual([expect.objectContaining({ id: "event-assistant", role: "assistant", text: "I am inspecting the Article route." })]);
    expect(renderTaskPage(model)).toContain("I am inspecting the Article route.");
    expect(renderTaskPage(model)).not.toContain("Need to inspect the rendered component before editing.");
  });

  it("projects the delivery plan into the task view model without exposing raw artifact payloads", () => {
    const model = taskPageViewModelFromSnapshot({
      task: {
        id: "task-1",
        title: "Review plan",
        stage: "waiting_user",
        createdAt: "2026-05-23T00:00:00.000Z",
        updatedAt: "2026-05-23T00:00:01.000Z"
      },
      artifacts: [{ id: "plan-1", kind: "delivery_plan", status: "current" }],
      events: [],
      plan: {
        goal: "文章详情页新增字数统计",
        files: ["frontend/src/routes/Article/Article.jsx"],
        steps: ["计算正文中文章字数", "展示预计阅读时间"],
        verifyCommands: ["pnpm test"],
        risks: ["Markdown body may be empty"]
      },
      runtime: null
    });

    expect(model.plan).toEqual({
      goal: "文章详情页新增字数统计",
      files: ["frontend/src/routes/Article/Article.jsx"],
      steps: ["计算正文中文章字数", "展示预计阅读时间"],
      verifyCommands: ["pnpm test"],
      risks: ["Markdown body may be empty"]
    });
    expect(renderTaskPage(model)).toContain("data-delivery-plan-card");
    expect(JSON.stringify(model.artifacts)).not.toContain("payload");
  });

  it("keeps internal execution prompts out of the transcript view model", () => {
    const model = taskPageViewModelFromSnapshot({
      task: {
        id: "task-1",
        title: "Run plan",
        stage: "executing",
        createdAt: "2026-05-23T00:00:00.000Z",
        updatedAt: "2026-05-23T00:00:01.000Z"
      },
      artifacts: [],
      events: [
        {
          id: "event-internal-prompt",
          taskId: "task-1",
          type: "runtime_event",
          stage: "executing",
          createdAt: "2026-05-23T00:00:00.100Z",
          payload: {
            subtype: "transcript.assistant",
            opencodeEventType: "message.part.updated",
            message: "You are executing a Vela PM-to-PR task in the configured git worktree.\n\nExecution contract: {...}\n\nDelivery plan: {...}"
          }
        },
        {
          id: "event-agent",
          taskId: "task-1",
          type: "runtime_event",
          stage: "executing",
          createdAt: "2026-05-23T00:00:00.200Z",
          payload: {
            subtype: "transcript.assistant",
            message: "I will update the Article route now."
          }
        }
      ],
      runtime: null
    });

    expect(model.transcript).toEqual([expect.objectContaining({ id: "event-agent", text: "I will update the Article route now." })]);
    expect(renderTaskPage(model)).toContain("I will update the Article route now.");
    expect(renderTaskPage(model)).not.toContain("You are executing a Vela PM-to-PR task");
    expect(renderTaskPage(model)).not.toContain("Execution contract");
  });

  it("keeps waiting permission focused on the blocking composer instead of auto-opening logs", () => {
    const model = taskPageViewModelFromSnapshot({
      task: {
        id: "task-1",
        title: "Run tests",
        stage: "waiting_permission",
        createdAt: "2026-05-23T00:00:00.000Z",
        updatedAt: "2026-05-23T00:00:01.000Z"
      },
      artifacts: [],
      events: [
        {
          id: "event-runtime-waiting-permission",
          taskId: "task-1",
          type: "runtime_event",
          stage: "waiting_permission",
          createdAt: "2026-05-23T00:00:00.200Z",
          payload: {
            subtype: "runtime.tool.completed",
            opencodeEventType: "session.next.tool.success",
            tool: "bash",
            command: "pnpm test",
            status: "completed"
          }
        }
      ],
      runtime: {
        status: "waiting_for_permission",
        worktree: { branch: "task/task-1" },
        controls: { canSteer: false, canStop: true, canCreatePr: false }
      }
    });

    expect(model.sidePanel.open).toBe(false);
    expect(model.sidePanel.activeTab).toBe("logs");
    expect(model.sidePanel.logLines).toEqual(expect.arrayContaining([expect.stringContaining("session.next.tool.success bash pnpm test completed")]));
  });

  it("applies live transcript, artifact, permission, and stage stream frames without raw OpenCode ids", () => {
    const snapshot = {
      task: {
        id: "task-1",
        title: "Add word count",
        stage: "created" as const,
        createdAt: "2026-05-23T00:00:00.000Z",
        updatedAt: "2026-05-23T00:00:00.000Z"
      },
      artifacts: [],
      events: [],
      permissions: [],
      runtime: null
    };

    const withTranscript = applyTaskEventToSnapshot(snapshot, {
      id: "event-message",
      type: "new_transcript_entry",
      role: "user",
      text: "文章详情页新增字数统计"
    });
    const withArtifact = applyTaskEventToSnapshot(withTranscript, {
      id: "artifact-context",
      type: "artifact_recorded",
      kind: "plan",
      selectedFiles: ["frontend/src/routes/Article/Article.jsx"]
    });
    const withPermission = applyTaskEventToSnapshot(withArtifact, {
      id: "perm-public-1",
      type: "permission_requested",
      title: "Allow git push",
      command: "git push",
      risk: "publishes branch",
      rawSessionId: "ses_secret"
    });
    const updated = applyTaskEventToSnapshot(withPermission, {
      id: "event-stage",
      type: "task_stage_changed",
      newStage: "plan_ready",
      rawSessionId: "ses_secret"
    });
    const model = taskPageViewModelFromSnapshot(updated);

    expect(updated.task.stage).toBe("plan_ready");
    expect(updated.artifacts).toContainEqual({ id: "artifact-context", kind: "plan", status: "current" });
    expect(updated.permissions).toContainEqual({
      id: "perm-public-1",
      title: "Allow git push",
      command: "git push",
      risk: "publishes branch",
      patterns: [],
      always: []
    });
    expect(model.transcript.map((entry) => entry.text)).toContain("文章详情页新增字数统计");
    expect(model.transcript.map((entry) => entry.text)).toContain("Context evidence: frontend/src/routes/Article/Article.jsx");
    expect(JSON.stringify(updated)).not.toContain("ses_secret");
  });

  it("uses streamed artifact status instead of defaulting live artifacts to current", () => {
    const snapshot = {
      task: {
        id: "task-1",
        title: "Add word count",
        stage: "executing" as const,
        createdAt: "2026-05-23T00:00:00.000Z",
        updatedAt: "2026-05-23T00:00:00.000Z"
      },
      artifacts: [{ id: "artifact-context", kind: "plan" as const, status: "current" as const }],
      events: [],
      runtime: null
    };

    const updated = applyTaskEventToSnapshot(snapshot, {
      id: "artifact-context",
      type: "artifact_recorded",
      kind: "plan",
      status: "stale",
      selectedFiles: ["frontend/src/routes/Article/Article.jsx"]
    });

    expect(updated.artifacts).toContainEqual({ id: "artifact-context", kind: "plan", status: "stale" });
  });

  it("preserves structured permission patterns from live permission frames", () => {
    const snapshot = {
      task: {
        id: "task-1",
        title: "Add word count",
        stage: "waiting_permission" as const,
        createdAt: "2026-05-23T00:00:00.000Z",
        updatedAt: "2026-05-23T00:00:00.000Z"
      },
      artifacts: [],
      events: [],
      permissions: [],
      runtime: null
    };

    const updated = applyTaskEventToSnapshot(snapshot, {
      id: "perm-public-1",
      type: "permission_requested",
      title: "Allow bash",
      command: "git push origin main",
      risk: "git push",
      patterns: ["git push", "git push origin main"],
      always: ["git push *"],
      backendPermissionId: "perm_backend_secret",
      rawSessionId: "ses_primary_secret"
    });

    expect(updated.permissions).toContainEqual({
      id: "perm-public-1",
      title: "Allow bash",
      command: "git push origin main",
      risk: "git push",
      patterns: ["git push", "git push origin main"],
      always: ["git push *"]
    });
    expect(JSON.stringify(updated)).not.toContain("perm_backend_secret");
    expect(JSON.stringify(updated)).not.toContain("ses_primary_secret");
  });

  it("applies OpenCode question stream frames as selectable clarification prompts", () => {
    const snapshot = {
      task: {
        id: "task-1",
        title: "Add word count",
        stage: "executing" as const,
        createdAt: "2026-05-23T00:00:00.000Z",
        updatedAt: "2026-05-23T00:00:00.000Z"
      },
      artifacts: [],
      events: [],
      permissions: [],
      runtime: null
    };

    const updated = applyTaskEventToSnapshot(snapshot, {
      id: "event-question",
      type: "question_requested",
      questionId: "que_1",
      rawSessionId: "ses_secret",
      questions: [
        {
          header: "Scope",
          question: "哪些页面需要改？",
          options: [
            { label: "Article", description: "文章详情页" },
            { label: "Profile", description: "个人页" }
          ],
          multiple: true,
          custom: true
        }
      ]
    });
    const model = taskPageViewModelFromSnapshot(updated);
    const html = renderTaskPage(model);

    expect(model.transcript[0]).toMatchObject({
      role: "system",
      text: "哪些页面需要改？",
      question: {
        questionId: "que_1"
      }
    });
    expect(html).toContain("data-question-id=\"que_1\"");
    expect(html).toContain("data-ai-event-card=\"question\"");
    expect(html).toContain("data-api-endpoint=\"/api/tasks/task-1/questions/que_1/respond\"");
    expect(html).toContain("data-question-option=\"Article\"");
    expect(html).toContain("data-action=\"reject-question\"");
    expect(html).not.toContain("<fieldset");
    expect(html).toContain("手动输入答案");
    expect(JSON.stringify(updated)).not.toContain("ses_secret");
  });

  it("renders Vela clarification questions against the clarification endpoint", () => {
    const model = taskPageViewModelFromSnapshot({
      task: {
        id: "task-1",
        title: "Add word count",
        stage: "clarifying" as const,
        createdAt: "2026-05-23T00:00:00.000Z",
        updatedAt: "2026-05-23T00:00:00.000Z"
      },
      artifacts: [],
      events: [],
      permissions: [],
      runtime: null,
      transcript: [
        {
          id: "clarification",
          role: "system",
          text: "请确认：展示位置",
          question: {
            answerMode: "clarification",
            questionId: "vela:clarification",
            questions: [
              {
                slot: "placement",
                header: "展示位置",
                question: "派生信息应该展示在页面的哪个位置？",
                options: [{ label: "正文下方", description: "推荐默认值" }],
                custom: true
              }
            ]
          }
        }
      ]
    });
    const html = renderTaskPage(model);

    expect(html).toContain("data-question-id=\"vela:clarification\"");
    expect(html).toContain("data-api-endpoint=\"/api/tasks/task-1/clarifications\"");
    expect(html).toContain("name=\"clarification-0\"");
    expect(html).toContain("正文下方");
    expect(html).not.toContain("<fieldset");
  });

  it("renders the active question from blockingInteraction instead of transcript inference", () => {
    const model = taskPageViewModelFromSnapshot({
      task: {
        id: "task-1",
        title: "Add word count",
        stage: "executing" as const,
        createdAt: "2026-05-23T00:00:00.000Z",
        updatedAt: "2026-05-23T00:00:00.000Z"
      },
      artifacts: [],
      events: [],
      permissions: [],
      runtime: null,
      transcript: [{ id: "status", role: "system", text: "OpenCode is waiting for input." }],
      blockingInteraction: {
        kind: "question",
        source: "opencode_runtime",
        question: {
          answerMode: "runtime_question",
          questionId: "que-public-1",
          questions: [
            {
              header: "Scope",
              question: "哪些页面需要改？",
              options: [{ label: "Article", description: "文章详情页" }],
              multiple: false,
              custom: true
            }
          ]
        }
      }
    });
    const html = renderTaskPage(model);

    expect(model.blockingInteraction).toMatchObject({ kind: "question" });
    expect(html).toContain("data-task-input-blocked=\"question\"");
    expect(html).toContain("data-question-id=\"que-public-1\"");
    expect(html).toContain("data-api-endpoint=\"/api/tasks/task-1/questions/que-public-1/respond\"");
  });

  it("renders native OpenCode permission actions instead of a binary allow-deny prompt", () => {
    const model = taskPageViewModelFromSnapshot({
      task: {
        id: "task-1",
        title: "Add word count",
        stage: "waiting_permission" as const,
        createdAt: "2026-05-23T00:00:00.000Z",
        updatedAt: "2026-05-23T00:00:00.000Z"
      },
      artifacts: [],
      events: [],
      permissions: [
        {
          id: "perm-public-1",
          title: "bash",
          command: "git push origin main",
          risk: "git push",
          patterns: ["git push origin main"],
          always: ["git push *"]
        }
      ],
      runtime: null
    });
    const html = renderTaskPage(model);

    expect(html).toContain("data-permission-id=\"perm-public-1\"");
    expect(html).toContain("data-action=\"allow-permission-once\"");
    expect(html).toContain("data-action=\"allow-permission-always\"");
    expect(html).toContain("data-action=\"reject-permission\"");
    expect(html).toContain("data-api-endpoint=\"/api/tasks/task-1/permissions/perm-public-1/respond\"");
    expect(html).toContain("git push *");
    expect(html).toContain("name=\"permission-reject-message\"");
    expect(html).not.toContain(">Allow<");
    expect(html).toContain("data-task-input-blocked=\"permission\"");
    expect(html).not.toContain("name=\"message\"");
  });

  it("keeps OpenCode questions as the only blocking composer surface when permission is also pending", () => {
    const model = taskPageViewModelFromSnapshot({
      task: {
        id: "task-1",
        title: "Add word count",
        stage: "executing" as const,
        createdAt: "2026-05-23T00:00:00.000Z",
        updatedAt: "2026-05-23T00:00:00.000Z"
      },
      artifacts: [],
      events: [
        {
          id: "event-question",
          taskId: "task-1",
          type: "message_received",
          stage: "executing" as const,
          createdAt: "2026-05-23T00:00:00.000Z",
          payload: {
            subtype: "question_requested",
            questionId: "que_1",
            questions: [{ header: "Scope", question: "哪些页面需要改？", options: [{ label: "Article", description: "" }] }]
          }
        }
      ],
      permissions: [
        {
          id: "perm-public-1",
          title: "bash",
          command: "git push origin main",
          risk: "git push",
          patterns: ["git push origin main"]
        }
      ],
      runtime: null
    });
    const html = renderTaskPage(model);

    expect(html).toContain("data-task-input-blocked=\"question\"");
    expect(html).toContain("data-question-id=\"que_1\"");
    expect(html).not.toContain("data-permission-id=\"perm-public-1\"");
    expect(html).not.toContain("name=\"message\"");
    expect(html).not.toContain("需要澄清");
    expect(html).not.toContain("Clarification requested");
  });

  it("removes answered OpenCode question prompts from interactive transcript cards", () => {
    const snapshot = {
      task: {
        id: "task-1",
        title: "Add word count",
        stage: "executing" as const,
        createdAt: "2026-05-23T00:00:00.000Z",
        updatedAt: "2026-05-23T00:00:00.000Z"
      },
      artifacts: [],
      events: [],
      permissions: [],
      runtime: null
    };

    const withQuestion = applyTaskEventToSnapshot(snapshot, {
      id: "event-question",
      type: "question_requested",
      questionId: "que_1",
      questions: [
        {
          header: "Scope",
          question: "哪些页面需要改？",
          options: [{ label: "Article", description: "文章详情页" }],
          multiple: false,
          custom: true
        }
      ]
    });
    const answered = applyTaskEventToSnapshot(withQuestion, {
      id: "event-answer",
      type: "question_answered",
      questionId: "que_1",
      answers: [["Article"]]
    });
    const model = taskPageViewModelFromSnapshot(answered);
    const html = renderTaskPage(model);

    expect(model.transcript.find((entry) => entry.id === "event-question")?.question).toBeUndefined();
    expect(model.transcript.map((entry) => entry.text)).toContain("已确认");
    expect(html).not.toContain("data-question-id=\"que_1\"");
    expect(html).not.toContain("data-action=\"answer-question\"");
  });

  it("keeps unanswered OpenCode questions visible when another question is answered", () => {
    const snapshot = {
      task: {
        id: "task-1",
        title: "Add word count",
        stage: "executing" as const,
        createdAt: "2026-05-23T00:00:00.000Z",
        updatedAt: "2026-05-23T00:00:00.000Z"
      },
      artifacts: [],
      events: [],
      permissions: [],
      runtime: null
    };

    const withFirstQuestion = applyTaskEventToSnapshot(snapshot, {
      id: "event-question-1",
      type: "question_requested",
      questionId: "que_1",
      questions: [{ header: "Scope", question: "改哪个页面？", options: [{ label: "Article", description: "" }] }]
    });
    const withSecondQuestion = applyTaskEventToSnapshot(withFirstQuestion, {
      id: "event-question-2",
      type: "question_requested",
      questionId: "que_2",
      questions: [{ header: "Verify", question: "跑什么测试？", options: [{ label: "pnpm test", description: "" }] }]
    });
    const answered = applyTaskEventToSnapshot(withSecondQuestion, {
      id: "event-answer-1",
      type: "question_answered",
      questionId: "que_1",
      answers: [["Article"]]
    });
    const html = renderTaskPage(taskPageViewModelFromSnapshot(answered));

    expect(html).not.toContain("data-question-id=\"que_1\"");
    expect(html).toContain("data-question-id=\"que_2\"");
    expect(html).toContain("跑什么测试？");
  });

  it("renders only the active OpenCode question in static task markup", () => {
    const model: TaskPageViewModel = {
      task: { id: "task-1", title: "Add word count", stage: "executing" },
      transcript: [
        {
          id: "event-question",
          role: "system",
          text: "需要确认两个细节",
          question: {
            questionId: "que_1",
            questions: [
              {
                header: "Scope",
                question: "派生信息展示在哪里？",
                options: [{ label: "Article header", description: "放在标题和作者信息附近" }]
              },
              {
                header: "Empty",
                question: "正文为空时如何展示？",
                options: [{ label: "Show zero", description: "字数为 0" }]
              }
            ]
          }
        }
      ],
      artifacts: [],
      permissions: [],
      controls: { canAcceptPlan: false, canRun: false, canStop: true, canVerify: false, canRetry: false, canCreatePr: false },
      pr: { status: "none", url: null },
      sidePanel: { open: true, activeTab: "logs", filesChanged: [], unifiedDiff: "", logLines: [], runtimeTimeline: [] }
    };

    const html = renderTaskPage(model);

    expect(html).toContain("data-question-wizard=\"true\"");
    expect(html).toContain("data-current-question-index=\"0\"");
    expect(html).toContain("派生信息展示在哪里？");
    expect(html).toContain("Article header");
    expect(html).not.toContain("正文为空时如何展示？");
    expect(html).not.toContain("Show zero");
  });

  it("advances single-choice question wizard state and submits all answers together", () => {
    const question = {
      questionId: "que_1",
      questions: [
        {
          header: "Scope",
          question: "派生信息展示在哪里？",
          options: [{ label: "Article header", description: "放在标题和作者信息附近" }],
          multiple: false
        },
        {
          header: "Empty",
          question: "正文为空时如何展示？",
          options: [{ label: "Show zero", description: "字数为 0" }],
          multiple: false
        }
      ]
    };

    const afterFirst = questionWizardNextState(question, { currentIndex: 0, review: false, answers: [[], []] }, "Article header");
    const afterSecond = questionWizardNextState(question, afterFirst, "Show zero");

    expect(afterFirst).toEqual({ currentIndex: 1, review: false, answers: [["Article header"], []] });
    expect(afterSecond).toEqual({ currentIndex: 1, review: true, answers: [["Article header"], ["Show zero"]] });
    expect(questionWizardSubmitBody(question, afterSecond)).toEqual({ questionId: "que_1", answers: [["Article header"], ["Show zero"]] });
  });

  it("keeps multi-select questions on the current step and allows manual answers", () => {
    const question = {
      questionId: "que_1",
      questions: [
        {
          header: "Scope",
          question: "哪些页面需要改？",
          options: [
            { label: "Article", description: "文章详情页" },
            { label: "Profile", description: "个人主页" }
          ],
          multiple: true
        },
        {
          header: "Verify",
          question: "如何验证？",
          options: [{ label: "pnpm test", description: "运行测试" }],
          multiple: false
        }
      ]
    };

    const afterArticle = questionWizardNextState(question, { currentIndex: 0, review: false, answers: [[], []] }, "Article");
    const afterProfile = questionWizardNextState(question, afterArticle, "Profile");
    const afterManual = questionWizardManualAnswerState(question, afterProfile, "Article 和 Profile 都需要");

    expect(afterArticle).toEqual({ currentIndex: 0, review: false, answers: [["Article"], []] });
    expect(afterProfile).toEqual({ currentIndex: 0, review: false, answers: [["Article", "Profile"], []] });
    expect(afterManual).toEqual({ currentIndex: 0, review: false, answers: [["Article 和 Profile 都需要"], []] });
  });

  it("preselects recommended question options without advancing the wizard", () => {
    const question = {
      questionId: "que_1",
      questions: [
        {
          header: "Placement",
          question: "展示在哪里？",
          options: [
            { label: "正文下方", description: "推荐默认值", recommended: true },
            { label: "标题下方", description: "更醒目" }
          ],
          multiple: false
        }
      ]
    };

    expect(questionWizardInitialState(question)).toEqual({ currentIndex: 0, review: false, answers: [["正文下方"]] });
  });

  it("ignores malformed runtime-like stream frames that omit the runtime_event type", () => {
    const snapshot = {
      task: {
        id: "task-1",
        title: "Add word count",
        stage: "executing" as const,
        createdAt: "2026-05-23T00:00:00.000Z",
        updatedAt: "2026-05-23T00:00:00.000Z"
      },
      artifacts: [],
      events: [],
      permissions: [],
      runtime: null
    };

    const updated = applyTaskEventToSnapshot(snapshot, {
      id: "event-tool",
      subtype: "runtime.tool.completed",
      tool: "bash",
      command: "pnpm test"
    });

    expect(updated.events).toHaveLength(0);
  });

  it("maps runtime tool events into structured transcript tool cards", () => {
    const updated = applyTaskEventToSnapshot(
      {
        task: {
          id: "task-1",
          title: "Add word count",
          stage: "executing",
          createdAt: "2026-05-23T00:00:00.000Z",
          updatedAt: "2026-05-23T00:00:00.000Z"
        },
        artifacts: [],
        events: [],
        runtime: null
      },
      {
        id: "event-tool",
        type: "runtime_event",
        subtype: "runtime.tool.completed",
        opencodeEventType: "session.next.tool.success",
        tool: "bash",
        title: "cd /home/raystorm/projects/Vela/.vela-worktrees/task-1 && pnpm test",
        command: "cd /home/raystorm/projects/Vela/.vela-worktrees/task-1 && pnpm test",
        filePath: "/home/raystorm/projects/Vela/.vela-worktrees/task-1/apps/web/src/runConsole.tsx",
        status: "completed"
      }
    );
    const model = taskPageViewModelFromSnapshot(updated);

    expect(model.transcript[0]).toMatchObject({
      role: "system",
      text: "终端",
      tool: {
        subtype: "runtime.tool.completed",
        tool: "bash",
        title: "终端",
        command: "pnpm test",
        targetFiles: ["apps/web/src/runConsole.tsx"],
        status: "completed"
      }
    });
    expect(JSON.stringify(model.transcript[0])).toContain("pnpm test");
    expect(JSON.stringify(model.transcript[0])).not.toContain("/home/raystorm/projects/Vela/.vela-worktrees/task-1");
  });

  it("keeps the review panel closed during running review stages", () => {
    const runningStages = ["auditing", "verifying"] as const;

    for (const stage of runningStages) {
      const model = taskPageViewModelFromSnapshot({
        task: {
          id: `task-${stage}`,
          title: "Review while running",
          stage,
          createdAt: "2026-05-21T00:00:00.000Z",
          updatedAt: "2026-05-21T00:00:01.000Z"
        },
        artifacts: [],
        diff: {
          files: ["frontend/src/routes/Article/Article.jsx"],
          unifiedDiff: "modified Article.jsx",
          source: "change_artifact"
        },
        logs: { lines: [`${stage} is still running`] },
        events: []
      });

      expect(model.sidePanel.open).toBe(false);
      expect(model.sidePanel.activeTab).toBe("logs");
      expect(renderTaskPage(model)).not.toContain("class=\"side-panel\"");
    }
  });

  it("opens the review panel for terminal stages", () => {
    const terminalStages = ["diff_ready", "audit_passed", "verified", "pr_ready", "pr_created", "failed", "cancelled"] as const;

    for (const stage of terminalStages) {
      const model = taskPageViewModelFromSnapshot({
        task: {
          id: `task-${stage}`,
          title: "Terminal task",
          stage,
          createdAt: "2026-05-21T00:00:00.000Z",
          updatedAt: "2026-05-21T00:00:01.000Z"
        },
        artifacts: [],
        logs: { lines: [`${stage} terminal`] },
        events: []
      });

      expect(model.sidePanel.open).toBe(true);
      expect(renderTaskPage(model)).toContain("class=\"side-panel\"");
    }
  });
});
