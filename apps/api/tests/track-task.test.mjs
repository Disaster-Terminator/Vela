import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildTaskReport,
  collectOpenCodeSessionEvidence,
  collectLocalTraceEvidence,
  isBlockingPlainTextPrompt,
  loadTrackTaskEnv,
  loadTraceInspection,
  loadTaskInspection,
  parseArgs,
  parseTraceArg,
  resolveApiTarget,
  resolveApiBaseUrl,
  selectTask,
  summarizeRemoteOpenCodeMessages
} from "../scripts/track-task.mjs";

const require = createRequire(import.meta.url);

describe("track-task operator helper", () => {
  it("resolves the API base URL from CLI, env, or local dev defaults", () => {
    expect(resolveApiBaseUrl(["--api", "http://127.0.0.1:9999"], {})).toBe("http://127.0.0.1:9999");
    expect(resolveApiBaseUrl([], { VELA_API_BASE_URL: "http://vela.local/" })).toBe("http://vela.local");
    expect(resolveApiBaseUrl([], { VELA_API_HOST: "0.0.0.0", VELA_API_PORT: "7777" })).toBe("http://0.0.0.0:7777");
    expect(resolveApiBaseUrl([], {})).toBe("http://127.0.0.1:8787");
  });

  it("resolves cloud API targets explicitly without falling back to local dev", () => {
    expect(resolveApiBaseUrl(["--cloud"], { VELA_TASK_TRACE_API_BASE_URL: "https://trace-worker.example.com/" })).toBe("https://trace-worker.example.com");
    expect(
      resolveApiBaseUrl(["--cloud"], {
        VELA_CLOUD_API_BASE_URL: "https://cloud-api.example.com/",
        CF_ACCESS_CLIENT_ID: "client-id",
        CF_ACCESS_CLIENT_SECRET: "client-secret"
      })
    ).toBe("https://cloud-api.example.com");
    expect(resolveApiBaseUrl(["--cloud", "--api", "https://override.example.com"], { VELA_API_PUBLIC_URL: "https://vela.example.com" })).toBe(
      "https://override.example.com"
    );
    expect(() => resolveApiBaseUrl(["--cloud"], {})).toThrow("Cloud task tracking requires --api, VELA_TASK_TRACE_API_BASE_URL, VELA_CLOUD_API_BASE_URL, VELA_API_PUBLIC_URL, or VELA_API_BASE_URL");
  });

  it("loads cloud trace credentials from the repository .env without overriding process env", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-track-task-env-"));
    writeFileSync(
      join(root, ".env"),
      [
        "VELA_API_PUBLIC_URL=https://vela.example.com",
        "CF_ACCESS_CLIENT_ID=from-file.access",
        "CF_ACCESS_CLIENT_SECRET=from-file-secret",
        "VELA_CURRENT_TASK_ID=task-from-file",
        ""
      ].join("\n")
    );

    const env = loadTrackTaskEnv(root, {
      CF_ACCESS_CLIENT_SECRET: "from-process-secret"
    });

    expect(env).toMatchObject({
      VELA_API_PUBLIC_URL: "https://vela.example.com",
      CF_ACCESS_CLIENT_ID: "from-file.access",
      CF_ACCESS_CLIENT_SECRET: "from-process-secret",
      VELA_CURRENT_TASK_ID: "task-from-file"
    });
    expect(resolveApiTarget(["--cloud"], env)).toMatchObject({
      apiBaseUrl: "https://vela.example.com",
      requestHeaders: {
        "CF-Access-Client-Id": "from-file.access",
        "CF-Access-Client-Secret": "from-process-secret"
      }
    });
    expect(parseArgs(["--cloud"], env)).toMatchObject({ cloud: true, taskId: "task-from-file" });
  });

  it("adds Cloudflare Access service token headers only for direct cloud targets", () => {
    expect(
      resolveApiTarget(["--cloud"], {
        VELA_API_PUBLIC_URL: "https://vela.example.com/",
        CF_ACCESS_CLIENT_ID: "client-id",
        CF_ACCESS_CLIENT_SECRET: "client-secret"
      })
    ).toMatchObject({
      apiBaseUrl: "https://vela.example.com",
      requestHeaders: {
        "CF-Access-Client-Id": "client-id",
        "CF-Access-Client-Secret": "client-secret"
      }
    });

    expect(resolveApiTarget(["--cloud"], { VELA_TASK_TRACE_API_BASE_URL: "https://trace-worker.example.com/" })).toMatchObject({
      apiBaseUrl: "https://trace-worker.example.com",
      requestHeaders: {}
    });

    expect(() => resolveApiTarget(["--cloud"], { VELA_API_PUBLIC_URL: "https://vela.example.com/" })).toThrow(
      "Direct cloud task tracking requires Cloudflare Access service token env or a token-wrapping worker URL"
    );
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
    expect(parseArgs(["--cloud", "cloud-task-1"])).toMatchObject({ cloud: true, taskId: "cloud-task-1" });
    expect(parseArgs(["--cloud"], { VELA_CURRENT_TASK_ID: "cloud-task-from-env" })).toMatchObject({ cloud: true, taskId: "cloud-task-from-env" });
    expect(parseArgs(["--trace", "task-1:ses_1"])).toMatchObject({ trace: "task-1:ses_1", taskId: "task-1", sessionId: "ses_1" });
    expect(parseArgs(["vela_trace=task-2:ses_2"])).toMatchObject({ trace: "vela_trace=task-2:ses_2", taskId: "task-2", sessionId: "ses_2" });
    expect(parseArgs(["d36ed315-f4e4-47c2-b3b3-a316c617b768:ses_17example"])).toMatchObject({
      trace: "d36ed315-f4e4-47c2-b3b3-a316c617b768:ses_17example",
      taskId: "d36ed315-f4e4-47c2-b3b3-a316c617b768",
      sessionId: "ses_17example"
    });
    expect(parseArgs([], { VELA_TRACE: "task-3:ses_3" })).toMatchObject({ trace: "task-3:ses_3", taskId: "task-3", sessionId: "ses_3" });
  });

  it("parses full Vela trace values into task and OpenCode session ids", () => {
    expect(parseTraceArg("vela_trace=d36ed315-f4e4-47c2-b3b3-a316c617b768:ses_17c631f1fffet3H6f4w0VmjB0P")).toEqual({
      taskId: "d36ed315-f4e4-47c2-b3b3-a316c617b768",
      sessionId: "ses_17c631f1fffet3H6f4w0VmjB0P"
    });
    expect(parseTraceArg("task-1:ses_1")).toEqual({ taskId: "task-1", sessionId: "ses_1" });
    expect(parseTraceArg("task-1")).toEqual({ taskId: "task-1", sessionId: undefined });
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
        artifacts: [{ id: "artifact-1", kind: "change_summary", status: "current" }],
        permissions: [{ id: "permission-1", title: "Run test", patterns: ["pnpm test"] }],
        diff: { files: ["src/app.ts"], unifiedDiff: "+changed" },
        logs: { lines: ["one", "two", "three"] },
        verify: { status: "pending", commands: [] },
        pr: { status: "not_ready", url: null }
      },
      events: {
        events: [
          { id: "e1", type: "message_received", stage: "planning", createdAt: "2026-05-25T07:59:00.000Z" },
          {
            id: "e2",
            type: "runtime_event",
            stage: "planning",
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
      diff: { files: ["src/app.ts"], unifiedDiff: "+changed" },
      localTrace: {
        taskId: "task-1",
        sessionId: "ses_1",
        matchedLogFiles: ["/tmp/opencode/log/trace.log"],
        plan: {
          path: "/tmp/worktrees/task-1/.vela/plan.md",
          exists: true,
          ready: true,
          heading: "Plan"
        },
        questionAskedEvidence: [],
        questionRegistryLines: ["registry"],
        permissionDenials: ["denied"],
        planWritePermissions: ["allowed"],
        relevantEvents: ["session"]
      }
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
    expect(report).toContain("local trace:");
    expect(report).toContain("matched OpenCode logs: 1");
    expect(report).toContain("question asked evidence: 0");
    expect(report).toContain("question registry only: 1");
    expect(report).toContain("plan ready: true");
    expect(report).toContain("permission denials: 1");
  });

  it("calls out tasks where the shell prompt was prepared but no runtime activity followed", () => {
    const report = buildTaskReport({
      task: {
        id: "task-1",
        title: "Search",
        stage: "planning",
        updatedAt: "2026-06-10T10:35:18.635Z"
      },
      snapshot: {
        task: {
          id: "task-1",
          title: "Search",
          stage: "planning",
          updatedAt: "2026-06-10T10:35:18.635Z"
        },
        runtime: { status: "ready", worktree: { branch: "vela/task-1" } },
        controls: { canAbort: true },
        transcript: [],
        artifacts: [],
        permissions: [],
        diff: { files: [], unifiedDiff: "" },
        logs: { lines: [] }
      },
      events: {
        events: [
          { id: "e1", type: "message_received", stage: "created", createdAt: "2026-06-10T10:35:18.577Z" },
          {
            id: "e2",
            type: "stage_transitioned",
            stage: "planning",
            createdAt: "2026-06-10T10:35:18.636Z",
            payload: { reason: "opencode_planning_started", autoPrompt: false, shellPromptPrepared: true }
          }
        ]
      }
    });

    expect(report).toContain("diagnostic findings:");
    expect(report).toContain("shell prompt prepared but no OpenCode runtime activity observed");
  });

  it("does not warn when the optional logs endpoint is absent and snapshot logs are available", async () => {
    const fetchImpl = async (url) => {
      const path = new URL(String(url)).pathname + new URL(String(url)).search;
      if (path === "/api/tasks/task-1/snapshot") {
        return jsonResponse({
          task: { id: "task-1", title: "Task", stage: "planning", updatedAt: "2026-06-10T10:35:18.635Z" },
          transcript: [],
          permissions: [],
          artifacts: [],
          diff: { files: [], unifiedDiff: "" },
          logs: { lines: ["snapshot event"] }
        });
      }
      if (path === "/api/tasks/task-1/logs") {
        return jsonResponse({ error: "Not Found" }, 404);
      }
      if (path === "/api/tasks/task-1/events") return jsonResponse({ events: [] });
      if (path === "/api/tasks/task-1/permissions") return jsonResponse({ permissions: [] });
      if (path === "/api/tasks/task-1/diff") return jsonResponse({ files: [], unifiedDiff: "" });
      throw new Error(`unexpected fetch ${path}`);
    };

    const inspection = await loadTaskInspection({ apiBaseUrl: "http://api.test", taskId: "task-1", fetchImpl });
    const report = buildTaskReport(inspection);

    expect(inspection.errors).toEqual([]);
    expect(report).toContain("data warnings: 0");
    expect(report).toContain("snapshot event");
  });

  it("surfaces OpenCode assistant API errors from the bound cloud session", async () => {
    const directory = "/data/worktrees/task-1";
    const encodedDirectory = Buffer.from(directory, "utf8").toString("base64url");
    const requests = [];
    const fetchImpl = async (url, init) => {
      requests.push({ url: String(url), headers: init?.headers ?? {} });
      const parsed = new URL(String(url));
      const path = parsed.pathname + parsed.search;
      if (path === "/api/tasks/task-1/snapshot") {
        return jsonResponse({
          task: { id: "task-1", title: "Search", stage: "planning", updatedAt: "2026-06-10T10:35:18.635Z" },
          runtime: { status: "ready", worktree: { branch: "vela/task-1", path: directory } },
          transcript: [],
          permissions: [],
          artifacts: [],
          diff: { files: [], unifiedDiff: "" },
          logs: { lines: [] },
          shellTarget: {
            href: `https://vela.example.com/opencode/${encodedDirectory}/session/ses_1?server_url=https%3A%2F%2Fvela.example.com%2Fopencode-server`,
            sessionBound: true
          }
        });
      }
      if (path === "/api/tasks/task-1/events") return jsonResponse({ events: [] });
      if (path === "/api/tasks/task-1/logs") return jsonResponse({ text: "" });
      if (path === "/api/tasks/task-1/permissions") return jsonResponse({ permissions: [] });
      if (path === "/api/tasks/task-1/diff") return jsonResponse({ files: [], unifiedDiff: "" });
      if (path === `/opencode-server/session/ses_1/message?directory=${encodeURIComponent(directory)}`) {
        return jsonResponse([
          {
            info: {
              role: "assistant",
              providerID: "litellm-cloud",
              modelID: "vela-v4-flash",
              error: {
                name: "APIError",
                data: {
                  message: 'Method Not Allowed: {"detail":"Method Not Allowed"}',
                  statusCode: 405,
                  metadata: { url: "https://llm.example.com/v1/chat/completions" }
                }
              }
            },
            parts: []
          }
        ]);
      }
      throw new Error(`unexpected fetch ${path}`);
    };

    const inspection = await loadTaskInspection({
      apiBaseUrl: "https://vela.example.com",
      taskId: "task-1",
      requestHeaders: { "CF-Access-Client-Id": "client-id", "CF-Access-Client-Secret": "client-secret" },
      fetchImpl
    });
    const report = buildTaskReport(inspection);

    expect(report).toContain("opencode runtime errors:");
    expect(report).toContain("APIError status=405 litellm-cloud/vela-v4-flash Method Not Allowed");
    expect(report).toContain("https://llm.example.com/v1/chat/completions");
    expect(requests.at(-1).headers["CF-Access-Client-Id"]).toBe("client-id");
  });

  it("collects compact local evidence for a trace without dumping full OpenCode logs", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-trace-inspect-"));
    const taskId = "task-1";
    const sessionId = "ses_1";
    const logRoot = join(root, ".opencode/vela/xdg/data/opencode/log");
    const worktreeRoot = join(root, ".vela-worktrees");
    const planDir = join(worktreeRoot, taskId, ".vela");
    mkdirSync(logRoot, { recursive: true });
    mkdirSync(planDir, { recursive: true });
    writeFileSync(
      join(logRoot, "trace.log"),
      [
        `INFO service=session id=${sessionId} directory=${join(worktreeRoot, taskId)} agent=vela-plan`,
        "INFO service=tool.registry status=started question",
        `INFO service=permission permission=edit pattern=.vela/plan.md action={"permission":"edit","pattern":".vela/plan.md","action":"allow"} evaluated`,
        "INFO service=permission permission=edit pattern=src/app.ts action={\"permission\":\"edit\",\"pattern\":\"*\",\"action\":\"deny\"} evaluated"
      ].join("\n")
    );
    writeFileSync(join(logRoot, "other.log"), "INFO unrelated");
    writeFileSync(join(planDir, "plan.md"), "# Plan\n\nDo it.\n\n<!-- vela:plan-ready -->\n");

    const evidence = collectLocalTraceEvidence({ taskId, sessionId, projectRoot: root });

    expect(evidence.matchedLogFiles).toEqual([join(logRoot, "trace.log")]);
    expect(evidence.plan).toMatchObject({ exists: true, ready: true, heading: "Plan" });
    expect(evidence.questionRegistryLines).toHaveLength(1);
    expect(evidence.questionAskedEvidence).toHaveLength(0);
    expect(evidence.planWritePermissions).toHaveLength(1);
    expect(evidence.permissionDenials).toHaveLength(1);
  });

  it("summarizes remote OpenCode subagent calls without dumping full messages", () => {
    const messages = [
      {
        info: { role: "assistant" },
        parts: [
          {
            type: "tool",
            tool: "question",
            state: {
              status: "completed",
              input: {
                questions: [
                  {
                    header: "探索策略",
                    question: "是否启用只读并行探索？",
                    options: [{ label: "启用只读并行探索 (Recommended)" }]
                  }
                ]
              },
              output: "启用只读并行探索 (Recommended)"
            }
          },
          {
            type: "text",
            text: "我将启动 3 个子代理分别探索后端、前端和测试边界。"
          },
          {
            type: "tool",
            tool: "task",
            state: {
              status: "completed",
              input: { subagent_type: "vela-explorer", description: "后端数据契约" },
              output: '<task id="ses_child_1"><task_result>后端结论</task_result></task>'
            }
          },
          {
            type: "tool",
            tool: "task",
            state: {
              status: "completed",
              input: { subagent_type: "vela-explorer", description: "前端入口" },
              output: '<task id="ses_child_2"><task_result>前端结论</task_result></task>'
            }
          },
          {
            type: "tool",
            tool: "question",
            state: {
              status: "completed",
              input: {
                questions: [
                  {
                    header: "定时时间输入",
                    question: "定时发布需要让用户设置未来发布时间。你希望用哪种交互方式？",
                    options: [{ label: "日期时间选择器 (Recommended)" }]
                  }
                ]
              },
              output: "日期时间选择器 (Recommended)"
            }
          },
          {
            type: "tool",
            tool: "task",
            state: {
              status: "completed",
              input: { subagent_type: "vela-reviewer", description: "计划审查" },
              output: '<task id="ses_child_3"><task_result>审查结论</task_result></task>'
            }
          }
        ]
      }
    ];

    const summary = summarizeRemoteOpenCodeMessages(messages);
    const report = buildTaskReport({
      task: { id: "task-1", title: "Task", stage: "planning", updatedAt: "now" },
      snapshot: { task: { id: "task-1", stage: "planning" }, runtime: null, controls: {}, transcript: [], artifacts: [], permissions: [], diff: { files: [] }, logs: { lines: [] } },
      remoteOpenCodeSession: summary
    });

    expect(summary.toolCounts).toMatchObject({ question: 2, task: 3 });
    expect(summary.assistantClaimedSubagents).toBe(3);
    expect(summary.explorationGate).toMatchObject({
      asked: true,
      selectedParallel: true,
      taskCallsAfterAnswer: 2,
      explorerTaskCallsAfterAnswer: 2,
      reviewerTaskCallsAfterAnswer: 0,
      explorationWindowClosedByQuestion: true
    });
    expect(summary.subagentResults).toHaveLength(3);
    expect(report).toContain("assistant claimed subagents: 3");
    expect(report).toContain("task calls before next question: 2");
    expect(report).not.toContain("后端结论");
  });

  it("bounds local trace evidence and calls out plan-write and verification denials", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-trace-bounded-"));
    const taskId = "task-1";
    const sessionId = "ses_1";
    const logRoot = join(root, ".opencode/vela/xdg/data/opencode/log");
    mkdirSync(logRoot, { recursive: true });
    const longPayload = "x".repeat(900);
    writeFileSync(
      join(logRoot, "trace.log"),
      [
        `INFO service=session id=${sessionId} directory=${join(root, ".vela-worktrees", taskId)} agent=vela-plan`,
        `INFO service=llm session.id=${sessionId} agent=vela-pilot mode=primary stream`,
        `INFO service=permission permission=write pattern=.vela/tasks/${taskId}/plan.md action={"permission":"write","pattern":"*","action":"deny"} evaluated ${longPayload}`,
        `INFO service=permission permission=bash pattern=pnpm test action={"permission":"bash","pattern":"pnpm test","action":"deny"} evaluated ${longPayload}`,
        ...Array.from({ length: 40 }, (_, index) => `INFO service=permission permission=edit pattern=src/${index}.ts action={"permission":"edit","pattern":"*","action":"deny"} evaluated ${longPayload}`)
      ].join("\n")
    );

    const evidence = collectLocalTraceEvidence({ taskId, sessionId, projectRoot: root });
    const report = buildTaskReport({
      task: { id: taskId, title: "Task", stage: "unknown", updatedAt: "unknown" },
      snapshot: { task: { id: taskId }, runtime: null, controls: {}, transcript: [], artifacts: [], permissions: [], diff: { files: [] }, logs: { lines: [] } },
      localTrace: evidence
    });

    expect(evidence.permissionDenials.length).toBeLessThanOrEqual(24);
    expect(evidence.relevantEvents.length).toBeLessThanOrEqual(24);
    expect(report).toContain("diagnostic findings:");
    expect(report).toContain("plan write permission denied");
    expect(report).toContain("verification command denied");
    expect(report).toContain("verification permission denials: 1");
    expect(report).toContain("session global denied tools:");
    expect(report).not.toContain(longPayload);
  });

  it("treats denied node syntax checks as verification denials", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-trace-node-check-"));
    const taskId = "task-1";
    const sessionId = "ses_1";
    const logRoot = join(root, ".opencode/vela/xdg/data/opencode/log");
    mkdirSync(logRoot, { recursive: true });
    writeFileSync(
      join(logRoot, "trace.log"),
      [
        `INFO service=session id=${sessionId} directory=${join(root, ".vela-worktrees", taskId)} agent=vela-plan`,
        `INFO service=llm session.id=${sessionId} agent=vela-pilot mode=primary stream`,
        `INFO service=permission permission=bash pattern=node -c backend/models/Article.js action={"permission":"bash","pattern":"*","action":"deny"} evaluated`
      ].join("\n")
    );

    const evidence = collectLocalTraceEvidence({ taskId, sessionId, projectRoot: root });

    expect(evidence.verificationCommandDenials).toHaveLength(1);
    expect(evidence.diagnostics.findings).toContain("verification command denied");
    expect(evidence.diagnostics.findings).toContain("Pilot session still has broad tool denies");
  });

  it("keeps same-log trace diagnostics scoped to the requested session", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-trace-session-scope-"));
    const taskId = "task-1";
    const sessionId = "ses_target";
    const otherTaskId = "task-2";
    const otherSessionId = "ses_other";
    const logRoot = join(root, ".opencode/vela/xdg/data/opencode/log");
    mkdirSync(logRoot, { recursive: true });
    writeFileSync(
      join(logRoot, "trace.log"),
      [
        `INFO service=session id=${otherSessionId} directory=${join(root, ".vela-worktrees", otherTaskId)} agent=vela-plan permission=[{"permission":"edit","pattern":"*","action":"deny"}] created`,
        `INFO service=llm session.id=${otherSessionId} agent=vela-pilot mode=primary stream`,
        `INFO service=permission permission=bash pattern=pnpm test action={"permission":"bash","pattern":"pnpm test","action":"deny"} evaluated`,
        `INFO service=session id=${sessionId} directory=${join(root, ".vela-worktrees", taskId)} agent=vela-plan permission=[{"permission":"write","pattern":".vela/tasks/${taskId}/plan.md","action":"allow"}] created`,
        `INFO service=permission permission=write pattern=.vela/tasks/${taskId}/plan.md action={"permission":"write","pattern":".vela/tasks/${taskId}/plan.md","action":"allow"} evaluated`
      ].join("\n")
    );

    const evidence = collectLocalTraceEvidence({ taskId, sessionId, projectRoot: root });

    expect(evidence.agentStageDiagnostics.llmAgents).toEqual([]);
    expect(evidence.verificationCommandDenials).toHaveLength(0);
    expect(evidence.planWritePermissions).toHaveLength(1);
  });

  it("summarizes profile leakage and broad denies without requiring raw log scans", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-trace-stage-mismatch-"));
    const taskId = "task-1";
    const sessionId = "ses_1";
    const logRoot = join(root, ".opencode/vela/xdg/data/opencode/log");
    const planDir = join(root, ".vela-worktrees", taskId, ".vela");
    mkdirSync(logRoot, { recursive: true });
    mkdirSync(planDir, { recursive: true });
    writeFileSync(
      join(logRoot, "trace.log"),
      [
        `INFO service=session id=${sessionId} directory=${join(root, ".vela-worktrees", taskId)} agent=vela-plan permission=[{"permission":"edit","pattern":"*","action":"deny"},{"permission":"write","pattern":"*","action":"deny"},{"permission":"bash","pattern":"*","action":"deny"}] created`,
        "INFO service=bus type=session.next.agent.switched publishing",
        `ERROR service=llm session.id=${sessionId} agent=vela-pilot error={"error":{"name":"AI_APICallError","requestBodyValues":{"messages":[{"role":"system","content":"# Vela Pilot"},{"role":"user","content":"Vela planning contract:\\nRules:\\n- Stay in planning mode."}]},"statusCode":502,"responseBody":"{\\"error\\":\\"litellm_cloud_proxy_error\\"}","isRetryable":true}} stream error`,
        `INFO service=llm session.id=${sessionId} agent=vela-pilot mode=primary stream`
      ].join("\n")
    );
    writeFileSync(join(planDir, "plan.md"), "# Plan\n\n<!-- vela:plan-ready -->\n");

    const evidence = collectLocalTraceEvidence({ taskId, sessionId, projectRoot: root });
    const report = buildTaskReport({
      task: { id: taskId, title: "Task", stage: "unknown", updatedAt: "unknown" },
      snapshot: { task: { id: taskId }, runtime: null, controls: {}, transcript: [], artifacts: [], permissions: [], diff: { files: [] }, logs: { lines: [] } },
      localTrace: evidence
    });

    expect(report).toContain("agent stage diagnostics:");
    expect(report).toContain("session created agent: vela-plan");
    expect(report).toContain("agent switch events: 1");
    expect(report).toContain("LLM agents: vela-pilot");
    expect(report).toContain("session global denied tools: bash, edit, write");
    expect(report).toContain("planning contract leaked into non-planner request: yes");
    expect(report).toContain("mixed state: planning contract leaked into non-planner request");
    expect(report).toContain("mixed state: Pilot session still has broad tool denies");
    expect(report).toContain("provider retry errors: 1");
    expect(report).toContain("litellm_cloud_proxy_error");
  });

  it("calls out missing plans that were never written", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-trace-missing-plan-"));
    const taskId = "task-1";
    const sessionId = "ses_1";
    const logRoot = join(root, ".opencode/vela/xdg/data/opencode/log");
    mkdirSync(logRoot, { recursive: true });
    writeFileSync(
      join(logRoot, "trace.log"),
      [
        `INFO service=session id=${sessionId} directory=${join(root, ".vela-worktrees", taskId)} agent=vela-plan permission=[{"permission":"write","pattern":"*","action":"deny"}] created`,
        `INFO service=llm session.id=${sessionId} agent=vela-plan mode=primary stream`,
        `INFO service=permission permission=read pattern=README.md action={"permission":"read","pattern":"*","action":"allow"} evaluated`
      ].join("\n")
    );

    const evidence = collectLocalTraceEvidence({ taskId, sessionId, projectRoot: root });
    const report = buildTaskReport({
      task: { id: taskId, title: "Task", stage: "unknown", updatedAt: "unknown" },
      snapshot: { task: { id: taskId }, runtime: null, controls: {}, transcript: [], artifacts: [], permissions: [], diff: { files: [] }, logs: { lines: [] } },
      localTrace: evidence
    });

    expect(report).toContain("plan exists: false");
    expect(report).toContain("plan write permissions: 0");
    expect(report).toContain("plan missing and no plan write attempt observed");
  });

  it("collects compact OpenCode session evidence without dumping the full transcript", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-opencode-session-evidence-"));
    const dbDir = join(root, ".opencode/vela/xdg/data/opencode");
    mkdirSync(dbDir, { recursive: true });
    const Database = require(require.resolve("better-sqlite3", { paths: [join(process.cwd(), "packages/storage"), process.cwd()] }));
    const dbPath = join(dbDir, "opencode.db");
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT NOT NULL, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, data TEXT NOT NULL);
    `);
    db.prepare("INSERT INTO message (id, session_id, time_created, data) VALUES (?, ?, ?, ?)").run(
      "msg_1",
      "ses_1",
      1,
      JSON.stringify({ role: "assistant", finish: "tool-calls" })
    );
    db.prepare("INSERT INTO part (id, message_id, session_id, time_created, data) VALUES (?, ?, ?, ?, ?)").run(
      "part_1",
      "msg_1",
      "ses_1",
      1,
      JSON.stringify({ type: "tool", tool: "skill" })
    );
    db.prepare("INSERT INTO message (id, session_id, time_created, data) VALUES (?, ?, ?, ?)").run(
      "msg_2",
      "ses_1",
      2,
      JSON.stringify({ role: "assistant", finish: "stop" })
    );
    db.prepare("INSERT INTO part (id, message_id, session_id, time_created, data) VALUES (?, ?, ?, ?, ?)").run(
      "part_2",
      "msg_2",
      "ses_1",
      2,
      JSON.stringify({ type: "text", text: "这个方案是否符合你的预期？确认后我就开始写详细实现计划。" })
    );
    db.close();

    const evidence = collectOpenCodeSessionEvidence({ sessionId: "ses_1", projectRoot: root });

    expect(evidence).toMatchObject({
      messageCount: 2,
      toolCounts: { skill: 1 },
      assistantTextStop: true,
      blockingPlainText: true
    });
    expect(evidence.finalAssistantText).toContain("是否符合你的预期");
  });

  it("collects skill and first action timeline from OpenCode session evidence", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-opencode-session-timeline-"));
    const dbDir = join(root, ".opencode/vela/xdg/data/opencode");
    mkdirSync(dbDir, { recursive: true });
    const Database = require(require.resolve("better-sqlite3", { paths: [join(process.cwd(), "packages/storage"), process.cwd()] }));
    const dbPath = join(dbDir, "opencode.db");
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT NOT NULL, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, data TEXT NOT NULL);
    `);
    db.prepare("INSERT INTO message (id, session_id, time_created, data) VALUES (?, ?, ?, ?)").run(
      "msg_1",
      "ses_1",
      1,
      JSON.stringify({ role: "assistant", finish: "tool-calls" })
    );
    const insertPart = db.prepare("INSERT INTO part (id, message_id, session_id, time_created, data) VALUES (?, ?, ?, ?, ?)");
    insertPart.run(
      "part_1",
      "msg_1",
      "ses_1",
      1,
      JSON.stringify({ type: "tool", tool: "skill", state: { input: { name: "superpowers:test-driven-development" } } })
    );
    insertPart.run(
      "part_2",
      "msg_1",
      "ses_1",
      2,
      JSON.stringify({ type: "tool", tool: "edit", state: { input: { filePath: "src/article.ts" } } })
    );
    insertPart.run(
      "part_3",
      "msg_1",
      "ses_1",
      3,
      JSON.stringify({ type: "tool", tool: "write", state: { input: { filePath: "src/article.test.ts" } } })
    );
    insertPart.run(
      "part_4",
      "msg_1",
      "ses_1",
      4,
      JSON.stringify({ type: "tool", tool: "bash", state: { input: { command: "pnpm test src/article.test.ts" } } })
    );
    db.close();

    const evidence = collectOpenCodeSessionEvidence({ sessionId: "ses_1", projectRoot: root });

    expect(evidence.skills).toEqual(["superpowers:test-driven-development"]);
    expect(evidence.timeline).toMatchObject({
      firstSourceWrite: { tool: "edit", filePath: "src/article.ts" },
      firstTestWrite: { tool: "write", filePath: "src/article.test.ts" },
      firstBashVerification: { tool: "bash", command: "pnpm test src/article.test.ts" }
    });
  });

  it("flags production edits that happen before the first tracked test edit", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-opencode-tdd-order-"));
    const dbDir = join(root, ".opencode/vela/xdg/data/opencode");
    mkdirSync(dbDir, { recursive: true });
    const Database = require(require.resolve("better-sqlite3", { paths: [join(process.cwd(), "packages/storage"), process.cwd()] }));
    const dbPath = join(dbDir, "opencode.db");
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT NOT NULL, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, data TEXT NOT NULL);
    `);
    db.prepare("INSERT INTO message (id, session_id, time_created, data) VALUES (?, ?, ?, ?)").run(
      "msg_1",
      "ses_1",
      1,
      JSON.stringify({ role: "assistant", finish: "tool-calls" })
    );
    const insertPart = db.prepare("INSERT INTO part (id, message_id, session_id, time_created, data) VALUES (?, ?, ?, ?, ?)");
    insertPart.run(
      "part_1",
      "msg_1",
      "ses_1",
      1,
      JSON.stringify({ type: "tool", tool: "skill", state: { input: { name: "superpowers:test-driven-development" } } })
    );
    insertPart.run(
      "part_2",
      "msg_1",
      "ses_1",
      2,
      JSON.stringify({ type: "tool", tool: "write", state: { input: { filePath: ".vela/plan.md" } } })
    );
    insertPart.run(
      "part_3",
      "msg_1",
      "ses_1",
      3,
      JSON.stringify({ type: "tool", tool: "edit", state: { input: { filePath: "backend/models/Article.js" } } })
    );
    insertPart.run(
      "part_4",
      "msg_1",
      "ses_1",
      4,
      JSON.stringify({ type: "tool", tool: "write", state: { input: { filePath: "backend/test/articles.test.js" } } })
    );
    db.close();

    const localTrace = collectLocalTraceEvidence({ taskId: "task-1", sessionId: "ses_1", projectRoot: root });
    const report = buildTaskReport({
      task: { id: "task-1", title: "Task", stage: "executing", updatedAt: "unknown" },
      snapshot: { task: { id: "task-1" }, runtime: null, controls: {}, transcript: [], artifacts: [], permissions: [], diff: { files: [] }, logs: { lines: [] } },
      localTrace
    });

    expect(localTrace.openCodeSession.timeline).toMatchObject({
      firstSourceWrite: { tool: "edit", filePath: "backend/models/Article.js" },
      firstTestWrite: { tool: "write", filePath: "backend/test/articles.test.js" }
    });
    expect(localTrace.diagnostics.findings).toContain("production code edit occurred before first tracked test edit");
    expect(report).toContain("TDD order: production edit before tracked test edit");
  });

  it("does not flag TDD order when the first tracked write is a test", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-opencode-red-first-"));
    const dbDir = join(root, ".opencode/vela/xdg/data/opencode");
    mkdirSync(dbDir, { recursive: true });
    const Database = require(require.resolve("better-sqlite3", { paths: [join(process.cwd(), "packages/storage"), process.cwd()] }));
    const dbPath = join(dbDir, "opencode.db");
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT NOT NULL, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, data TEXT NOT NULL);
    `);
    db.prepare("INSERT INTO message (id, session_id, time_created, data) VALUES (?, ?, ?, ?)").run(
      "msg_1",
      "ses_1",
      1,
      JSON.stringify({ role: "assistant", finish: "tool-calls" })
    );
    const insertPart = db.prepare("INSERT INTO part (id, message_id, session_id, time_created, data) VALUES (?, ?, ?, ?, ?)");
    insertPart.run(
      "part_1",
      "msg_1",
      "ses_1",
      1,
      JSON.stringify({ type: "tool", tool: "write", state: { input: { filePath: "backend/test/articles.test.js" } } })
    );
    insertPart.run(
      "part_2",
      "msg_1",
      "ses_1",
      2,
      JSON.stringify({ type: "tool", tool: "edit", state: { input: { filePath: "backend/models/Article.js" } } })
    );
    db.close();

    const localTrace = collectLocalTraceEvidence({ taskId: "task-1", sessionId: "ses_1", projectRoot: root });

    expect(localTrace.openCodeSession.timeline.tddOrder).toBe("test_first");
    expect(localTrace.diagnostics.findings).not.toContain("production code edit occurred before first tracked test edit");
  });

  it("summarizes Gate 1 subagent compliance without dumping the full session transcript", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-opencode-gate1-evidence-"));
    const dbDir = join(root, ".opencode/vela/xdg/data/opencode");
    mkdirSync(dbDir, { recursive: true });
    const Database = require(require.resolve("better-sqlite3", { paths: [join(process.cwd(), "packages/storage"), process.cwd()] }));
    const dbPath = join(dbDir, "opencode.db");
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT NOT NULL, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, data TEXT NOT NULL);
    `);
    const insertMessage = db.prepare("INSERT INTO message (id, session_id, time_created, data) VALUES (?, ?, ?, ?)");
    const insertPart = db.prepare("INSERT INTO part (id, message_id, session_id, time_created, data) VALUES (?, ?, ?, ?, ?)");
    insertMessage.run("msg_1", "ses_1", 1, JSON.stringify({ role: "assistant", finish: "tool-calls" }));
    insertPart.run(
      "part_1",
      "msg_1",
      "ses_1",
      1,
      JSON.stringify({
        type: "tool",
        tool: "question",
        state: {
          status: "completed",
          input: {
            questions: [
              {
                header: "探索策略",
                question: "是否启用只读并行探索？",
                options: [{ label: "启用只读并行探索" }, { label: "单 agent 探索" }]
              }
            ]
          },
          output: "User has answered your questions: \"是否启用只读并行探索？\"=\"启用只读并行探索\"."
        }
      })
    );
    insertMessage.run("msg_2", "ses_1", 2, JSON.stringify({ role: "assistant", finish: "tool-calls" }));
    insertPart.run(
      "part_2",
      "msg_2",
      "ses_1",
      2,
      JSON.stringify({ type: "reasoning", text: "The available tools are: bash, edit, glob, grep, question, read, skill, write. There's no `task` tool listed." })
    );
    insertPart.run("part_3", "msg_2", "ses_1", 3, JSON.stringify({ type: "tool", tool: "read", state: { input: { filePath: "frontend/src" } } }));
    db.close();

    const evidence = collectOpenCodeSessionEvidence({ sessionId: "ses_1", projectRoot: root });
    const report = buildTaskReport({
      task: { id: "task-1", title: "Task", stage: "planning", updatedAt: "unknown" },
      snapshot: { task: { id: "task-1" }, runtime: null, controls: {}, transcript: [], artifacts: [], permissions: [], diff: { files: [] }, logs: { lines: [] } },
      localTrace: {
        taskId: "task-1",
        sessionId: "ses_1",
        matchedLogFiles: [],
        plan: { path: "/tmp/plan.md", exists: false, ready: false },
        questionAskedEvidence: [],
        questionRegistryLines: [],
        permissionDenials: [],
        planWritePermissions: [],
        planWriteDenials: [],
        verificationCommandDenials: [],
        relevantEvents: [],
        openCodeSession: evidence,
        agentStageDiagnostics: { sessionCreatedAgent: undefined, agentSwitchEvents: 0, llmAgents: [], globalDeniedTools: [], planningContractInNonPlannerRequest: false, providerRetryErrors: [], mixedState: [] },
        diagnostics: { findings: [] }
      }
    });

    expect(evidence.explorationGate).toMatchObject({
      asked: true,
      selectedParallel: true,
      taskCallsAfterAnswer: 0,
      explorerTaskCallsAfterAnswer: 0,
      reviewerTaskCallsAfterAnswer: 0,
      firstToolAfterAnswer: "read",
      assistantReportedTaskUnavailable: true
    });
    expect(report).toContain("Gate 1 exploration:");
    expect(report).toContain("selected parallel: yes");
    expect(report).toContain("task calls before next question: 0");
    expect(report).toContain("first tool after answer: read");
    expect(report).toContain("assistant reported task unavailable: yes");
  });

  it("flags selected Gate 1 parallel exploration when fewer than two vela-explorer task calls are observed", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-opencode-gate1-single-task-"));
    const dbDir = join(root, ".opencode/vela/xdg/data/opencode");
    mkdirSync(dbDir, { recursive: true });
    const Database = require(require.resolve("better-sqlite3", { paths: [join(process.cwd(), "packages/storage"), process.cwd()] }));
    const dbPath = join(dbDir, "opencode.db");
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT NOT NULL, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, data TEXT NOT NULL);
    `);
    const insertMessage = db.prepare("INSERT INTO message (id, session_id, time_created, data) VALUES (?, ?, ?, ?)");
    const insertPart = db.prepare("INSERT INTO part (id, message_id, session_id, time_created, data) VALUES (?, ?, ?, ?, ?)");
    insertMessage.run("msg_1", "ses_1", 1, JSON.stringify({ role: "assistant", finish: "tool-calls" }));
    insertPart.run(
      "part_1",
      "msg_1",
      "ses_1",
      1,
      JSON.stringify({
        type: "tool",
        tool: "question",
        state: {
          status: "completed",
          input: {
            questions: [
              {
                header: "探索策略",
                question: "是否启用只读并行探索？",
                options: [{ label: "启用只读并行探索" }, { label: "单 agent 探索" }]
              }
            ]
          },
          output: "User has answered your questions: \"是否启用只读并行探索？\"=\"启用只读并行探索\"."
        }
      })
    );
    insertMessage.run("msg_2", "ses_1", 2, JSON.stringify({ role: "assistant", finish: "tool-calls" }));
    insertPart.run("part_2", "msg_2", "ses_1", 2, JSON.stringify({ type: "tool", tool: "task", state: { input: { description: "后端探索", subagent_type: "vela-explorer" } } }));
    insertMessage.run("msg_3", "ses_1", 3, JSON.stringify({ role: "assistant", finish: "tool-calls" }));
    insertPart.run("part_3", "msg_3", "ses_1", 3, JSON.stringify({ type: "tool", tool: "task", state: { input: { description: "计划审查", subagent_type: "vela-reviewer" } } }));
    insertMessage.run("msg_4", "ses_1", 4, JSON.stringify({ role: "assistant", finish: "tool-calls" }));
    insertPart.run("part_4", "msg_4", "ses_1", 4, JSON.stringify({ type: "tool", tool: "task", state: { input: { description: "二次计划审查", subagent_type: "vela-reviewer" } } }));
    db.close();

    const localTrace = collectLocalTraceEvidence({ taskId: "task-1", sessionId: "ses_1", projectRoot: root });
    const report = buildTaskReport({
      task: { id: "task-1", title: "Task", stage: "planning", updatedAt: "unknown" },
      snapshot: { task: { id: "task-1" }, runtime: null, controls: {}, transcript: [], artifacts: [], permissions: [], diff: { files: [] }, logs: { lines: [] } },
      localTrace
    });

    expect(localTrace.openCodeSession.explorationGate).toMatchObject({
      asked: true,
      selectedParallel: true,
      taskCallsAfterAnswer: 3,
      explorerTaskCallsAfterAnswer: 1,
      reviewerTaskCallsAfterAnswer: 2,
      firstToolAfterAnswer: "task"
    });
    expect(localTrace.diagnostics.findings).toContain("parallel exploration selected but only 1 vela-explorer task call(s) observed");
    expect(report).toContain("task calls before next question: 3");
    expect(report).toContain("vela-explorer task calls before next question: 1");
    expect(report).toContain("vela-reviewer task calls before next question: 2");
    expect(report).toContain("tool=task");
    expect(report).toContain("subagent_type=vela-explorer");
    expect(report).toContain("parallel exploration selected but only 1 vela-explorer task call(s) observed");
  });

  it("flags empty subagent task results and child tool errors", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-opencode-empty-subagent-"));
    const dbDir = join(root, ".opencode/vela/xdg/data/opencode");
    mkdirSync(dbDir, { recursive: true });
    const Database = require(require.resolve("better-sqlite3", { paths: [join(process.cwd(), "packages/storage"), process.cwd()] }));
    const dbPath = join(dbDir, "opencode.db");
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT NOT NULL, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, data TEXT NOT NULL);
    `);
    const insertMessage = db.prepare("INSERT INTO message (id, session_id, time_created, data) VALUES (?, ?, ?, ?)");
    const insertPart = db.prepare("INSERT INTO part (id, message_id, session_id, time_created, data) VALUES (?, ?, ?, ?, ?)");
    insertMessage.run("msg_1", "ses_parent", 1, JSON.stringify({ role: "assistant", finish: "tool-calls" }));
    insertPart.run(
      "part_1",
      "msg_1",
      "ses_parent",
      1,
      JSON.stringify({
        type: "tool",
        tool: "question",
        state: {
          status: "completed",
          input: {
            questions: [
              {
                header: "探索策略",
                question: "是否启用只读并行探索？",
                options: [{ label: "启用只读并行探索" }, { label: "单 agent 探索" }]
              }
            ]
          },
          output: "User has answered your questions: \"是否启用只读并行探索？\"=\"启用只读并行探索\"."
        }
      })
    );
    insertMessage.run("msg_2", "ses_parent", 2, JSON.stringify({ role: "assistant", finish: "tool-calls" }));
    insertPart.run(
      "part_2",
      "msg_2",
      "ses_parent",
      2,
      JSON.stringify({
        type: "tool",
        tool: "task",
        state: {
          status: "completed",
          input: { description: "后端探索", subagent_type: "vela-explorer" },
          metadata: { sessionId: "ses_child" },
          output: "<task id=\"ses_child\" state=\"completed\">\n<task_result>\n\n</task_result>\n</task>"
        }
      })
    );
    insertPart.run(
      "part_skill",
      "msg_2",
      "ses_parent",
      3,
      JSON.stringify({
        type: "tool",
        tool: "skill",
        state: {
          status: "completed",
          input: { name: "superpowers/executing-plans" },
          output: "loaded"
        }
      })
    );
    insertPart.run(
      "part_edit",
      "msg_2",
      "ses_parent",
      4,
      JSON.stringify({
        type: "tool",
        tool: "edit",
        state: {
          status: "completed",
          input: { filePath: "src/app.ts" },
          output: "edited"
        }
      })
    );
    insertPart.run(
      "part_3",
      "msg_2",
      "ses_parent",
      5,
      JSON.stringify({
        type: "tool",
        tool: "bash",
        state: {
          status: "error",
          input: { command: "echo done" },
          error: "Vela delivery verification is missing."
        }
      })
    );
    insertMessage.run("msg_child", "ses_child", 3, JSON.stringify({ role: "assistant", finish: "tool-calls" }));
    insertPart.run(
      "part_child",
      "msg_child",
      "ses_child",
      3,
      JSON.stringify({
        type: "tool",
        tool: "read",
        state: {
          status: "error",
          input: { filePath: "/outside/project" },
          error: "The user rejected permission to use this specific tool call."
        }
      })
    );
    db.close();

    const localTrace = collectLocalTraceEvidence({ taskId: "task-1", sessionId: "ses_parent", projectRoot: root });
    const report = buildTaskReport({
      task: { id: "task-1", title: "Task", stage: "planning", updatedAt: "unknown" },
      snapshot: { task: { id: "task-1" }, runtime: null, controls: {}, transcript: [], artifacts: [], permissions: [], diff: { files: [] }, logs: { lines: [] } },
      localTrace
    });

    expect(localTrace.openCodeSession.subagentResults).toEqual([
      expect.objectContaining({
        sessionId: "ses_child",
        subagentType: "vela-explorer",
        emptyResult: true,
        resultChars: 0,
        childToolErrors: 1
      })
    ]);
    expect(localTrace.openCodeSession.toolErrors).toEqual([
      expect.stringContaining("tool=bash"),
    ]);
    expect(localTrace.openCodeSession.explorationGate).toMatchObject({
      emptyExplorerTaskResultsAfterAnswer: 1
    });
    expect(localTrace.openCodeSession.tddGate).toMatchObject({
      executingPlansLoaded: true,
      tddLoaded: false,
      firstTddGuardedEditBeforeTdd: "src/app.ts"
    });
    expect(localTrace.diagnostics.findings).toContain("parallel exploration had 1 empty vela-explorer task result(s)");
    expect(localTrace.diagnostics.findings).toContain("subagent child sessions had tool errors: 1");
    expect(localTrace.diagnostics.findings).toContain("opencode tool errors observed: 1");
    expect(localTrace.diagnostics.findings).toContain("code/test/config edit occurred before loading test-driven-development skill");
    expect(report).toContain("subagent results:");
    expect(report).toContain("tool errors:");
    expect(report).toContain("TDD gate:");
    expect(report).toContain("empty_result");
    expect(report).toContain("child_tool_errors=1");
  });

  it("reports blocking plain-text prompts in the compact task report", () => {
    const report = buildTaskReport({
      task: { id: "task-1", title: "Task", stage: "planning", updatedAt: "unknown" },
      snapshot: { task: { id: "task-1" }, runtime: null, controls: {}, transcript: [], artifacts: [], permissions: [], diff: { files: [] }, logs: { lines: [] } },
      localTrace: {
        taskId: "task-1",
        sessionId: "ses_1",
        matchedLogFiles: [],
        plan: { path: "/tmp/plan.md", exists: false, ready: false },
        questionAskedEvidence: [],
        questionRegistryLines: [],
        permissionDenials: [],
        planWritePermissions: [],
        planWriteDenials: [],
        verificationCommandPermissions: [],
        verificationCommandDenials: [],
        relevantEvents: [],
        openCodeSession: {
          toolCounts: { skill: 2 },
          skills: ["superpowers:test-driven-development"],
          timeline: {
            firstSourceWrite: { tool: "edit", filePath: "src/article.ts" },
            firstTestWrite: { tool: "write", filePath: "src/article.test.ts" },
            firstBashVerification: { tool: "bash", command: "pnpm test src/article.test.ts" }
          },
          finalAssistantText: "这个方案是否符合你的预期？确认后继续。",
          assistantTextStop: true,
          blockingPlainText: true
        }
      }
    });

    expect(report).toContain("opencode session evidence:");
    expect(report).toContain("blocking plain-text prompt: yes");
    expect(report).toContain("tool counts: {\"skill\":2}");
    expect(report).toContain("skills: superpowers:test-driven-development");
    expect(report).toContain("first source write: edit src/article.ts");
    expect(report).toContain("first test write: write src/article.test.ts");
    expect(report).toContain("first bash verification: pnpm test src/article.test.ts");
  });

  it("recognizes plain-text approval gates that must use the Question tool", () => {
    expect(isBlockingPlainTextPrompt("这个方案是否符合你的预期？")).toBe(true);
    expect(isBlockingPlainTextPrompt("确认后我就开始写详细实现计划。")).toBe(true);
    expect(isBlockingPlainTextPrompt("请问你希望选择哪个方案？")).toBe(true);
    expect(isBlockingPlainTextPrompt("你倾向于哪种方案：1. 随机 slug 2. 保持当前逻辑")).toBe(true);
    expect(isBlockingPlainTextPrompt("我将继续写计划并验证。")).toBe(false);
  });

  it("falls back to local trace evidence when the task is not in the current API database", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-trace-api-missing-"));
    const taskId = "task-1";
    const sessionId = "ses_1";
    const logRoot = join(root, ".opencode/vela/xdg/data/opencode/log");
    const planDir = join(root, ".vela-worktrees", taskId, ".vela");
    const runtimeDir = join(root, ".vela/runtime");
    mkdirSync(logRoot, { recursive: true });
    mkdirSync(planDir, { recursive: true });
    mkdirSync(runtimeDir, { recursive: true });
    writeFileSync(join(logRoot, "trace.log"), `INFO service=session id=${sessionId} directory=${join(root, ".vela-worktrees", taskId)} agent=vela-plan`);
    writeFileSync(join(planDir, "plan.md"), "# Plan\n\n<!-- vela:plan-ready -->\n");
    const Database = require(require.resolve("better-sqlite3", { paths: [join(process.cwd(), "packages/storage"), process.cwd()] }));
    const db = new Database(join(runtimeDir, "dev-8787.db"));
    db.exec(`
      CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, stage TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, archived_at TEXT);
      CREATE TABLE task_events (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, type TEXT NOT NULL, stage TEXT NOT NULL, payload_json TEXT NOT NULL, created_at TEXT NOT NULL);
    `);
    db.prepare("INSERT INTO tasks (id, title, stage, created_at, updated_at, archived_at) VALUES (?, ?, ?, ?, ?, ?)").run(
      taskId,
      "Local task",
      "pr_created",
      "2026-06-10T00:00:00.000Z",
      "2026-06-10T00:10:00.000Z",
      null
    );
    db.prepare("INSERT INTO task_events (id, task_id, type, stage, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
      "event-pr",
      taskId,
      "pr_created",
      "pr_created",
      JSON.stringify({ url: "https://github.com/example/repo/pull/1" }),
      "2026-06-10T00:10:00.000Z"
    );
    db.close();

    const inspection = await loadTraceInspection({
      apiBaseUrl: "http://api.test",
      taskId,
      sessionId,
      projectRoot: root,
      fetchImpl: async () => jsonResponse({ error: "Not Found" }, 404)
    });

    expect(inspection.errors).toMatchObject([{ name: "api", message: "http://api.test/api/tasks/task-1/snapshot failed 404: Not Found" }]);
    expect(inspection.localTrace.plan).toMatchObject({ exists: true, ready: true });
    const report = buildTaskReport(inspection);
    expect(report).toContain("API task unavailable; local trace evidence follows and may still prove task progress.");
    expect(report).toContain("local task db:");
    expect(report).toContain("stage: pr_created");
    expect(report).toContain("https://github.com/example/repo/pull/1");
    expect(report).toContain("local trace:");
    expect(report).not.toContain("This task cannot continue through OpenCode runtime controls");
  });

  it("does not mix local trace evidence into cloud task inspections", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-cloud-trace-no-local-"));
    const taskId = "task-1";
    const sessionId = "ses_1";
    const logRoot = join(root, ".opencode/vela/xdg/data/opencode/log");
    const planDir = join(root, ".vela-worktrees", taskId, ".vela");
    mkdirSync(logRoot, { recursive: true });
    mkdirSync(planDir, { recursive: true });
    writeFileSync(join(logRoot, "trace.log"), `INFO service=session id=${sessionId} directory=${join(root, ".vela-worktrees", taskId)} agent=vela-plan`);
    writeFileSync(join(planDir, "plan.md"), "# Plan\n\n<!-- vela:plan-ready -->\n");

    const inspection = await loadTraceInspection({
      apiBaseUrl: "https://vela.example.com",
      taskId,
      sessionId,
      projectRoot: root,
      localEvidence: false,
      fetchImpl: async () => jsonResponse({ detail: "Method Not Allowed" }, 405)
    });
    const report = buildTaskReport(inspection);

    expect(inspection.localTrace).toBeUndefined();
    expect(report).toContain("API task unavailable; no local trace fallback was requested for this target.");
    expect(report).not.toContain("local trace:");
    expect(report).not.toContain("plan ready: true");
    expect(report).not.toContain("This task cannot continue through OpenCode runtime controls");
  });

  it("keeps fetch failure causes visible in cloud task inspections", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-cloud-fetch-cause-"));
    const taskId = "task-1";
    const sessionId = "ses_1";
    const fetchError = new TypeError("fetch failed");
    fetchError.cause = { code: "UND_ERR_CONNECT_TIMEOUT", message: "Connect Timeout Error" };

    const inspection = await loadTraceInspection({
      apiBaseUrl: "https://vela.example.com",
      taskId,
      sessionId,
      projectRoot: root,
      localEvidence: false,
      fetchImpl: async () => {
        throw fetchError;
      }
    });
    const report = buildTaskReport(inspection);

    expect(inspection.errors[0].message).toContain("fetch failed");
    expect(inspection.errors[0].message).toContain("UND_ERR_CONNECT_TIMEOUT");
    expect(inspection.errors[0].message).toContain("Connect Timeout Error");
    expect(report).toContain("UND_ERR_CONNECT_TIMEOUT");
    expect(report).not.toContain("local trace:");
  });

  it("calls out tasks that have no runtime binding", () => {
    const report = buildTaskReport({
      task: {
        id: "task-1",
        title: "Fix bug",
        stage: "planning",
        updatedAt: "2026-05-25T08:00:00.000Z"
      },
      snapshot: {
        task: {
          id: "task-1",
          title: "Fix bug",
          stage: "planning",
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

  it("sends Cloudflare Access headers to every direct cloud task inspection request", async () => {
    const target = resolveApiTarget(["--cloud"], {
      VELA_API_PUBLIC_URL: "https://vela.example.com/",
      CF_ACCESS_CLIENT_ID: "client-id",
      CF_ACCESS_CLIENT_SECRET: "client-secret"
    });
    const requests = [];
    const fetchImpl = async (url, init) => {
      requests.push({ url: String(url), headers: init?.headers ?? {} });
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
          diff: { files: [], unifiedDiff: "" },
          logs: { lines: [] }
        });
      }
      if (path === "/api/tasks/task-1/events") return jsonResponse({ events: [] });
      if (path === "/api/tasks/task-1/logs") return jsonResponse({ text: "" });
      if (path === "/api/tasks/task-1/permissions") return jsonResponse({ permissions: [] });
      if (path === "/api/tasks/task-1/diff") return jsonResponse({ files: [], unifiedDiff: "" });
      throw new Error(`unexpected fetch ${path}`);
    };

    await loadTaskInspection({ apiBaseUrl: target.apiBaseUrl, taskId: "task-1", requestHeaders: target.requestHeaders, fetchImpl });

    expect(requests).toHaveLength(5);
    expect(requests.every((request) => request.headers["CF-Access-Client-Id"] === "client-id")).toBe(true);
    expect(requests.every((request) => request.headers["CF-Access-Client-Secret"] === "client-secret")).toBe(true);
  });
});

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
