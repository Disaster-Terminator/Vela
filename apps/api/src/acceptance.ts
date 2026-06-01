import type { ChangeArtifact, PrArtifact, TaskRuntimeBinding, VerifyReport } from "@vela/core";
import { createRepoRunnerFromEnv, type RepoRunner } from "@vela/repo-runner";
import { buildApiApp, type BuildApiAppOptions } from "./index.js";
import { spawnSync } from "node:child_process";

export type P0ApiAcceptanceInput = {
  env?: Record<string, string | undefined>;
  requirement?: string;
  databasePath?: string;
  disallowFakeRuntime?: boolean;
};

export type P0ApiAcceptanceSummary = {
  ok: true;
  taskId: string;
  stage: string;
  artifacts: string[];
  diff: {
    files: string[];
    source: string;
  };
  verify: {
    status: string;
    commands: Array<{ command: string; status: string }>;
  };
  pr: {
    status: string;
    url: string | null;
  };
  logs: {
    lineCount: number;
  };
};

export async function runP0ApiAcceptance(input: P0ApiAcceptanceInput = {}): Promise<P0ApiAcceptanceSummary> {
  const env = input.env ?? process.env;
  if (input.disallowFakeRuntime && (env.VELA_ACCEPTANCE_FAKE_EXECUTION === "1" || env.VELA_ACCEPTANCE_FAKE_PR === "1")) {
    throw new Error("P0 acceptance requires real execution and real PR handoff; fake execution/PR flags are for tests only.");
  }
  const repoRunner = createRepoRunnerFromEnv(env);
  const app = buildApiApp({
    databasePath: input.databasePath ?? ":memory:",
    clarificationGate: true,
    ...acceptanceRuntimeOptions(env, repoRunner)
  });

  try {
    const created = await injectOk(app, "POST", "/api/tasks", {
      requirement: input.requirement ?? "文章详情页新增字数统计"
    });
    const taskId = requireString(created.task?.id, "created.task.id");

    await injectOk(app, "POST", `/api/tasks/${taskId}/clarifications`, {
      answers: [
        { slot: "placement", value: "正文下方" },
        { slot: "emptyBodyBehavior", value: "正文为空时显示 0 字" }
      ]
    });
    await injectOk(app, "POST", `/api/tasks/${taskId}/plan/accept`);
    if (env.VELA_ACCEPTANCE_FAKE_EXECUTION !== "1" && !env.VELA_OPENCODE_SERVER_URL?.trim()) {
      throw new Error(
        "OpenCode execution adapter is not configured or did not produce verification artifacts; set VELA_ACCEPTANCE_FAKE_EXECUTION=1 for a dry-run acceptance check or wire the real execution adapter."
      );
    }

    const beforePr = await waitForExecutionSnapshot(app, taskId, acceptanceWaitMs(env));
    if (!beforePr.verify) {
      throw new Error(
        "OpenCode execution adapter is not configured or did not produce verification artifacts; set VELA_ACCEPTANCE_FAKE_EXECUTION=1 for a dry-run acceptance check or wire the real execution adapter."
      );
    }
    if (beforePr.verify.status !== "passed") {
      throw new Error(`Verifier failed: ${JSON.stringify(beforePr.verify.commands)}`);
    }
    if (beforePr.task?.stage !== "pr_ready") {
      const artifacts = await injectOk(app, "GET", `/api/tasks/${taskId}/artifacts`);
      const changeArtifact = requireArray(artifacts.artifacts, "artifacts.artifacts")
        .map((artifact) => asRecord(artifact))
        .find((artifact) => artifact.kind === "change_artifact");
      const changePayload = asRecord(changeArtifact?.payload);
      const diff = await injectOk(app, "GET", `/api/tasks/${taskId}/diff`);
      throw new Error(
        [
          `Execution did not reach pr_ready; current stage is ${String(beforePr.task?.stage ?? "unknown")}.`,
          `auditStatus=${String(changePayload.auditStatus ?? "unknown")}`,
          `diff.files=${requireArray(diff.files, "diff.files").join(",") || "(none)"}`,
          "Check diff audit status, OpenCode output, and logs."
        ].join(" ")
      );
    }
    const diffBeforePr = await injectOk(app, "GET", `/api/tasks/${taskId}/diff`);
    assertP0ArticleDiff(requireString(diffBeforePr.unifiedDiff, "diff.unifiedDiff"));

    await injectOk(app, "POST", `/api/tasks/${taskId}/pr`, {
      title: `Vela acceptance: ${beforePr.task.title}`,
      body: "Created by Vela P0 API acceptance command."
    });

    const snapshot = await injectOk(app, "GET", `/api/tasks/${taskId}/snapshot`);
    const diff = await injectOk(app, "GET", `/api/tasks/${taskId}/diff`);
    const logs = await injectOk(app, "GET", `/api/tasks/${taskId}/logs`);

    return {
      ok: true,
      taskId,
      stage: requireString(snapshot.task?.stage, "snapshot.task.stage"),
      artifacts: uniqueStrings(
        requireArray(snapshot.artifacts, "snapshot.artifacts").map((artifact) =>
          requireString(asRecord(artifact).kind, "artifact.kind")
        )
      ),
      diff: {
        files: requireArray(diff.files, "diff.files").map((file) => String(file)),
        source: requireString(diff.source, "diff.source")
      },
      verify: {
        status: requireString(snapshot.verify?.status, "snapshot.verify.status"),
        commands: requireArray(snapshot.verify?.commands, "snapshot.verify.commands").map((command) => ({
          command: requireString(asRecord(command).command, "verify.commands[].command"),
          status: requireString(asRecord(command).status, "verify.commands[].status")
        }))
      },
      pr: {
        status: requireString(snapshot.pr?.status, "snapshot.pr.status"),
        url: typeof snapshot.pr?.url === "string" ? snapshot.pr.url : null
      },
      logs: {
        lineCount: requireArray(logs.events, "logs.events").length
      }
    };
  } finally {
    await app.close();
  }
}

async function waitForExecutionSnapshot(
  app: ReturnType<typeof buildApiApp>,
  taskId: string,
  timeoutMs = 180_000
): Promise<Record<string, any>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    const snapshot = await injectOk(app, "GET", `/api/tasks/${taskId}/snapshot`);
    if (snapshot.verify || snapshot.task?.stage === "failed" || snapshot.task?.stage === "cancelled") {
      return snapshot;
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(500, Math.max(0, deadline - Date.now()))));
  }
  return injectOk(app, "GET", `/api/tasks/${taskId}/snapshot`);
}

function acceptanceWaitMs(env: Record<string, string | undefined>): number {
  const configured = Number(env.VELA_ACCEPTANCE_WAIT_MS ?? env.VELA_OPENCODE_RUN_TIMEOUT_MS ?? env.VELA_OPENCODE_RUN_WAIT_MS);
  return Number.isFinite(configured) && configured > 0 ? configured + 5_000 : 180_000;
}

export function formatP0ApiAcceptanceSummary(summary: P0ApiAcceptanceSummary): string {
  return [
    "Vela P0 API acceptance",
    `ok: ${summary.ok}`,
    `taskId: ${summary.taskId}`,
    `stage: ${summary.stage}`,
    `artifacts: ${summary.artifacts.join(", ")}`,
    `diff.files: ${summary.diff.files.join(", ") || "(none)"}`,
    `diff.source: ${summary.diff.source}`,
    `verify: ${summary.verify.status}`,
    `verify.commands: ${summary.verify.commands.map((command) => `${command.command}=${command.status}`).join(", ")}`,
    `pr: ${summary.pr.status}`,
    `pr.url: ${summary.pr.url ?? "(none)"}`,
    `logs.lines: ${summary.logs.lineCount}`
  ].join("\n");
}

function acceptanceRuntimeOptions(env: Record<string, string | undefined>, repoRunner: RepoRunner): Partial<BuildApiAppOptions> {
  const worktrees = new Map<string, ReturnType<RepoRunner["createTaskWorktree"]>>();
  const fakeExecution = env.VELA_ACCEPTANCE_FAKE_EXECUTION === "1";
  const fakePr = env.VELA_ACCEPTANCE_FAKE_PR === "1";
  const prepareCommand = env.VELA_ACCEPTANCE_PREPARE_COMMAND?.trim();

  return {
    githubEnv: env,
    bindRuntime: ({ task, now }) => {
      const worktree = repoRunner.createTaskWorktree({ taskId: task.id });
      if (prepareCommand) {
        runPrepareCommand(prepareCommand, worktree.path, env);
      }
      worktrees.set(task.id, worktree);
      return {
        schemaVersion: "vela.runtime_binding.v1",
        id: `runtime-${task.id}`,
        taskId: task.id,
        worktree: {
          id: `worktree-${task.id}`,
          path: worktree.path,
          branch: worktree.branch,
          baseSha: worktree.baseSha
        },
        runtime: {
          kind: "opencode",
          status: "executing",
          ownership: "attached",
          serverProcessRef: {
            provider: "opencode-server",
            rawId: "acceptance-server",
            serverUrl: env.VELA_OPENCODE_SERVER_URL ?? "http://127.0.0.1:4096"
          },
          primarySessionRef: {
            provider: "opencode",
            rawId: `acceptance-session-${task.id}`,
            serverUrl: env.VELA_OPENCODE_SERVER_URL ?? "http://127.0.0.1:4096"
          }
        },
        createdAt: now,
        updatedAt: now
      } satisfies TaskRuntimeBinding;
    },
    runTask: fakeExecution
      ? async ({ binding }) => ({
          logs: ["acceptance fake execution adapter produced a deterministic change artifact"],
        changeArtifact: fakeChangeArtifact(
          binding.worktree.baseSha,
            env.VELA_ACCEPTANCE_FAKE_AUDIT_STATUS === "failed" ? "failed" : "passed",
            { omitReadingTime: env.VELA_ACCEPTANCE_FAKE_OMIT_READING_TIME === "1" }
        ),
          verifyReport: fakeVerifyReport(env.VELA_ACCEPTANCE_FAKE_VERIFY_STATUS === "failed" ? "failed" : "passed")
        })
      : undefined,
    createPr: fakePr
      ? async ({ task, binding }) =>
          ({
            schemaVersion: "vela.pr.v1",
            provider: "github",
            owner: "Disaster-Terminator",
            repo: "conduit-realworld-example-app",
            branch: binding.worktree.branch,
            commitSha: "acceptance-commit",
            url: `https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/${task.id.slice(0, 8)}`,
            status: "created"
          }) satisfies PrArtifact
      : undefined
  };
}

function runPrepareCommand(command: string, cwd: string, env: Record<string, string | undefined>): void {
  const result = spawnSync(command, {
    cwd,
    shell: true,
    encoding: "utf8",
    env: { ...process.env, ...env }
  });

  if (result.status !== 0) {
    throw new Error(
      `VELA_ACCEPTANCE_PREPARE_COMMAND failed (${result.status ?? "signal"}): ${result.stderr || result.stdout || command}`
    );
  }
}

function assertP0ArticleDiff(unifiedDiff: string): void {
  if (!/\b(wordCount|words?|字数?)\b|字/.test(unifiedDiff)) {
    throw new Error("Diff does not show article word count behavior");
  }
  if (!/(reading|readTime|readingTime|minutes?|分钟|阅读时间)/i.test(unifiedDiff)) {
    throw new Error("Diff does not show estimated reading time behavior");
  }
}

function fakeChangeArtifact(
  baseSha: string,
  auditStatus: ChangeArtifact["auditStatus"],
  options: { omitReadingTime?: boolean } = {}
): ChangeArtifact {
  const patch = options.omitReadingTime
    ? "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n+const wordCount = body.length;\n+<p>{wordCount} 字</p>"
    : "diff --git a/frontend/src/routes/Article/Article.jsx b/frontend/src/routes/Article/Article.jsx\n+const wordCount = body.length;\n+const readingMinutes = Math.max(1, Math.ceil(wordCount / 200));\n+<p>{wordCount} 字 · {readingMinutes} 分钟阅读</p>";
  return {
    schemaVersion: "vela.change.v1",
    baseSha,
    headSha: "acceptance-head",
    filesChanged: [
      { path: "frontend/src/routes/Article/Article.jsx", changeType: "modify" },
      { path: "frontend/src/routes/Article/Article.test.jsx", changeType: "add" }
    ],
    diffSummary: "modified Article.jsx",
    patch,
    forbiddenFilesTouched: [],
    riskFlags: [],
    auditStatus
  };
}

function fakeVerifyReport(status: VerifyReport["status"]): VerifyReport {
  return {
    schemaVersion: "vela.verify.v1",
    commands: [
      {
        command: "npm run test",
        cwd: "acceptance-worktree",
        required: true,
        exitCode: status === "passed" ? 0 : 1,
        durationMs: 1,
        status
      }
    ],
    status
  };
}

async function injectOk(
  app: ReturnType<typeof buildApiApp>,
  method: "GET" | "POST",
  url: string,
  payload?: Record<string, unknown>
): Promise<Record<string, any>> {
  const response = await app.inject({ method, url, ...(payload === undefined ? {} : { payload }) });
  if (response.statusCode >= 400) {
    throw new Error(`${method} ${url} failed ${response.statusCode}: ${response.body}`);
  }
  return response.json() as Record<string, any>;
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Acceptance summary missing string field: ${field}`);
  }
  return value;
}

function requireArray(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error(`Acceptance summary missing array field: ${field}`);
  }
  return value;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Acceptance summary expected object");
  }
  return value as Record<string, unknown>;
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values)];
}
