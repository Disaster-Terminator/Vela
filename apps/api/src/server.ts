import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_VELA_OPENCODE_PROFILE_ROOT,
  DEFAULT_VELA_RUNTIME_ROOT,
  DEFAULT_VELA_TASK_ARTIFACT_ROOT,
  DEFAULT_VELA_TASK_WORKTREE_ROOT,
  prHandoffPublicBody,
  prHandoffPublicTitle,
  type TaskRuntimeBinding
} from "@vela/core";
import {
  buildPilotPermissionRules,
  buildVelaArtifactWorkspace,
  createOpenCodeHttpClient,
  parseOpenCodeModelRef,
  resolveOpenCodeExecutionSession,
  toOpenCodeSessionModelRef,
  VELA_PILOT_AGENT,
  type OpenCodeHttpClient,
  type OpenCodePromptModelRef,
  type PromptAsyncInput
} from "@vela/opencode-runner";
import { createPullRequestArtifactWithGh, githubRepoFromGitRemoteUrl, type GhRunner, type GitRunner } from "@vela/pr";
import { createRepoRunnerFromEnv } from "@vela/repo-runner";
import { buildApiApp, type BuildApiAppOptions, type RuntimeStatusMode, type RuntimeStatusReport } from "./index.js";

export type ApiServerEnv = Record<string, string | undefined>;

export type StartApiServerInput = {
  env?: ApiServerEnv;
};

const defaultDatabasePath = resolve(dirname(fileURLToPath(import.meta.url)), "../../..", DEFAULT_VELA_RUNTIME_ROOT, "vela.db");

export function apiOptionsFromEnv(env: ApiServerEnv = process.env): BuildApiAppOptions {
  const databasePath = databasePathFromEnv(env);
  ensureDatabaseDirectory(databasePath);

  const cleanupDeletedTask = env.VELA_SANDBOX_REPO_PATH?.trim()
    ? ((input: { taskId: string; worktreePath?: string }) => {
        const runner = createRepoRunnerFromEnv(env);
        const worktreePath = input.worktreePath ?? runner.resolveWorktreePath(input.taskId);
        runner.cleanupWorktree(worktreePath);
      })
    : undefined;

  return {
    databasePath,
    clarificationGate: env.VELA_CLARIFICATION_GATE !== "0",
    requireRuntime: env.VELA_REQUIRE_RUNTIME === "1",
    githubEnv: env,
    bindRuntime: runtimeBinderFromEnv(env),
    runtimeAdapter: runtimeAdapterFromEnv(env),
    createPr: createPrProviderFromEnv(env),
    exposeOpenCodeShell: env.VELA_EXPOSE_OPENCODE_SHELL === "1",
    exposeOpenCodeShellChrome: env.VELA_OPENCODE_SHELL_CHROME === "1",
    opencodeAppUrl: env.VELA_OPENCODE_APP_URL?.trim(),
    runtimeStatus: runtimeStatusFromEnv(env),
    cleanupDeletedTask
  };
}

export function createPrProviderFromEnv(
  env: ApiServerEnv = process.env,
  deps: { gitRun?: GitRunner; ghRun?: GhRunner } = {}
): BuildApiAppOptions["createPr"] | undefined {
  const repo = githubRepoFromEnv(env);
  const provider = env.VELA_GITHUB_PR_PROVIDER?.trim() || env.VELA_PR_PROVIDER?.trim();
  if (!repo && provider !== "gh") return undefined;
  const gitRun = deps.gitRun ?? runGit;
  const ghRun = deps.ghRun ?? runGh;
  const remote = env.VELA_GITHUB_REMOTE?.trim() || env.VELA_PR_REMOTE?.trim() || "origin";
  const configuredBase = env.VELA_GITHUB_BASE_BRANCH?.trim() || env.VELA_PR_BASE_BRANCH?.trim() || "main";

  return async (input) => {
    const headBranch = input.request.headBranch || input.prHandoff?.headBranch || input.binding.worktree.branch;
    const baseBranch = input.request.baseBranch || input.prHandoff?.baseBranch || configuredBase;
    const title = input.request.title || (input.prHandoff ? prHandoffPublicTitle(input.prHandoff) : undefined) || input.task.title;
    const body = input.request.body || (input.prHandoff ? prHandoffPublicBody(input.prHandoff) : undefined);
    const commitSha = input.prHandoff?.commitSha || input.changeArtifact.headSha;
    const targetRepo = repo ?? githubRepoFromGitRemoteUrl(gitRun(input.binding.worktree.path, ["remote", "get-url", remote]).stdout);

    gitRun(input.binding.worktree.path, ["push", remote, headBranch]);
    return createPullRequestArtifactWithGh({
      cwd: input.binding.worktree.path,
      ...(targetRepo ? { owner: targetRepo.owner, repo: targetRepo.repo } : {}),
      headBranch,
      baseBranch,
      title,
      body,
      commitSha,
      run: ghRun
    });
  };
}

function githubRepoFromEnv(env: ApiServerEnv): { owner: string; repo: string } | undefined {
  const repository = env.VELA_GITHUB_REPOSITORY?.trim() || env.VELA_PR_REPOSITORY?.trim() || env.GITHUB_REPOSITORY?.trim();
  const [repositoryOwner, repositoryName] = repository?.split("/", 2) ?? [];
  const owner = env.VELA_GITHUB_OWNER?.trim() || repositoryOwner;
  const repo = env.VELA_GITHUB_REPO?.trim() || env.VELA_GITHUB_REPOSITORY_NAME?.trim() || repositoryName;
  return owner && repo ? { owner, repo } : undefined;
}

export function databasePathFromEnv(env: ApiServerEnv): string {
  const explicitPath = env.VELA_DATABASE_PATH?.trim();
  if (explicitPath) {
    return explicitPath;
  }

  const databaseUrl = env.VELA_DATABASE_URL?.trim();
  if (databaseUrl?.startsWith("file:")) {
    return databaseUrl.slice("file:".length);
  }

  return databaseUrl || defaultDatabasePath;
}

export async function startApiServer(input: StartApiServerInput = {}) {
  const env = input.env ?? process.env;
  const app = buildApiApp(apiOptionsFromEnv(env));
  const host = env.VELA_API_HOST?.trim() || "127.0.0.1";
  const port = parsePort(env.VELA_API_PORT, 8787);

  await app.listen({ host, port });
  const address = app.server.address();
  const actualPort = address && typeof address !== "string" ? address.port : port;
  return { app, host, port: actualPort };
}

export function runtimeStatusFromEnv(env: ApiServerEnv = process.env): RuntimeStatusReport {
  const requireRuntime = env.VELA_REQUIRE_RUNTIME === "1";
  const sandboxRepoPath = env.VELA_SANDBOX_REPO_PATH?.trim();
  const opencodeServerUrl = env.VELA_OPENCODE_SERVER_URL?.trim();
  const taskWorktreeRoot = env.VELA_WORKTREE_ROOT?.trim() || DEFAULT_VELA_TASK_WORKTREE_ROOT;
  const taskArtifactRoot = env.VELA_TASK_ARTIFACT_ROOT?.trim() || DEFAULT_VELA_TASK_ARTIFACT_ROOT;
  const opencodeProfileRoot = env.VELA_OPENCODE_PROFILE_ROOT?.trim() || DEFAULT_VELA_OPENCODE_PROFILE_ROOT;
  const liveRunRoot = env.VELA_LIVE_RUN_ROOT?.trim();
  const databasePath = databasePathFromEnv(env);
  const velaRuntimeRoot = databasePath && databasePath !== ":memory:" ? dirname(resolve(databasePath)) : undefined;
  const sandboxRepoConfigured = Boolean(sandboxRepoPath);
  const opencodeServerConfigured = Boolean(opencodeServerUrl);
  const runtimeAdapterConfigured = opencodeServerConfigured;
  const missing = [
    ...(requireRuntime && !sandboxRepoConfigured ? ["VELA_SANDBOX_REPO_PATH"] : []),
    ...(requireRuntime && !opencodeServerConfigured ? ["VELA_OPENCODE_SERVER_URL"] : [])
  ];
  const mode: RuntimeStatusMode = missing.length > 0 ? "misconfigured" : sandboxRepoConfigured && runtimeAdapterConfigured ? "full_runtime" : "chat_only";

  return {
    mode,
    requireRuntime,
    sandboxRepoConfigured,
    opencodeServerConfigured,
    runtimeAdapterConfigured,
    ...(sandboxRepoPath ? { sandboxRepoPath } : {}),
    worktreeRoot: taskWorktreeRoot,
    taskWorktreeRoot,
    taskArtifactRoot,
    opencodeProfileRoot,
    ...(velaRuntimeRoot ? { velaRuntimeRoot } : {}),
    ...(liveRunRoot ? { liveRunRoot } : {}),
    ...(opencodeServerUrl ? { opencodeServerUrl } : {}),
    missing
  };
}

export function renderRuntimeStatusReport(report: RuntimeStatusReport): string {
  const modeLabel =
    report.mode === "full_runtime"
      ? "FULL END-TO-END"
      : report.mode === "unreachable"
        ? "UNREACHABLE"
        : report.mode === "misconfigured"
          ? "MISCONFIGURED"
          : "CHAT / DRY-RUN";
  const lines = [
    "Vela runtime status",
    `Runtime mode: ${modeLabel}`,
    `Runtime required: ${report.requireRuntime ? "yes" : "no"}`,
    `Sandbox repo: ${report.sandboxRepoPath ?? "(not configured)"}`,
    `Vela runtime root: ${report.velaRuntimeRoot ?? "(default)"}`,
    `Task worktree root: ${report.taskWorktreeRoot ?? report.worktreeRoot ?? "(default)"}`,
    `Task artifact root: ${report.taskArtifactRoot ?? ".vela"}`,
    `OpenCode profile root: ${report.opencodeProfileRoot ?? "(default)"}`,
    ...(report.liveRunRoot ? [`Live run root: ${report.liveRunRoot}`] : []),
    `OpenCode server: ${report.opencodeServerUrl ?? "(not configured)"}`,
    `Runtime adapter: ${report.runtimeAdapterConfigured ? "configured" : "not configured"}`
  ];
  if (report.missing.length > 0) {
    lines.push(`Missing: ${report.missing.join(", ")}`);
  }
  if (report.runtimeUnavailableReason) {
    lines.push(`Unavailable: ${report.runtimeUnavailableReason}`);
  }
  return lines.join("\n");
}

export function runtimeBinderFromEnv(env: ApiServerEnv): BuildApiAppOptions["bindRuntime"] | undefined {
  if (!env.VELA_SANDBOX_REPO_PATH) {
    return undefined;
  }

  const repoRunner = createRepoRunnerFromEnv(env);
  const prepareCommand = env.VELA_WORKTREE_PREPARE_COMMAND?.trim() || env.VELA_ACCEPTANCE_PREPARE_COMMAND?.trim();
  const serverUrl = env.VELA_OPENCODE_SERVER_URL?.trim() || "http://127.0.0.1:4096";

  return ({ task, now }) => {
    const worktree = repoRunner.createTaskWorktree({ taskId: task.id });
    if (prepareCommand) {
      runPrepareCommand(prepareCommand, worktree.path, env);
    }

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
        status: "ready",
        ownership: "attached",
        serverProcessRef: {
          provider: "opencode-server",
          rawId: "configured-server",
          serverUrl
        },
        primarySessionRef: {
          provider: "opencode",
          rawId: `pending-${task.id}`,
          serverUrl
        }
      },
      createdAt: now,
      updatedAt: now
    } satisfies TaskRuntimeBinding;
  };
}

export function runtimeAdapterFromEnv(env: ApiServerEnv): BuildApiAppOptions["runtimeAdapter"] | undefined {
  const serverUrl = env.VELA_OPENCODE_SERVER_URL?.trim();
  if (!serverUrl) {
    return undefined;
  }
  const configuredServerUrl = serverUrl;
  const configuredModel = parseOpenCodeModelRef(env.VELA_OPENCODE_MODEL);
  const promptVerify = {
    timeoutMs: parseNonNegativeInt(env.VELA_OPENCODE_PROMPT_VERIFY_TIMEOUT_MS, 420_000),
    intervalMs: parseNonNegativeInt(env.VELA_OPENCODE_PROMPT_VERIFY_INTERVAL_MS, 2_000)
  };

  function clientFor(binding: TaskRuntimeBinding) {
    return createOpenCodeHttpClient({
      baseUrl: binding.runtime.primarySessionRef.serverUrl || configuredServerUrl,
      worktreePath: binding.worktree.path
    });
  }

  return {
    async startPlanning(binding, { task, requirement, autoPrompt = true }) {
      const client = clientFor(binding);
      writeVelaAgentMode(binding.worktree.path, { agent: VELA_PILOT_AGENT, taskId: task.id });
      const sessionResolution = await resolveOpenCodeExecutionSession({
        primarySessionRef: binding.runtime.primarySessionRef,
        serverUrl: binding.runtime.primarySessionRef.serverUrl || configuredServerUrl,
        createSession: () => client.createSession({
          title: task.title,
          agent: VELA_PILOT_AGENT,
          permission: buildPilotPermissionRules(),
          ...(configuredModel ? { model: toOpenCodeSessionModelRef(configuredModel) } : {})
        })
      });
      if (!autoPrompt) {
        return { primarySessionRef: sessionResolution.primarySessionRef };
      }
      const prompt = {
        agent: VELA_PILOT_AGENT,
        parts: [{ type: "text", text: buildPilotPrompt(task, requirement, binding.worktree.path) }]
      } satisfies PromptAsyncInput;
      await promptAsyncWithOpenCodeModel(client, sessionResolution.session.id, prompt, configuredModel, promptVerify);
      return { primarySessionRef: sessionResolution.primarySessionRef };
    },
    async steer(binding, message, delivery = "deferred") {
      await clientFor(binding).prompt(binding.runtime.primarySessionRef.rawId, {
        agent: VELA_PILOT_AGENT,
        ...(configuredModel ? { model: configuredModel } : {}),
        parts: [{ type: "text", text: message }]
      }, delivery);
    },
    async abort(binding) {
      return clientFor(binding).abort(binding.runtime.primarySessionRef.rawId);
    },
    async kill(binding) {
      await clientFor(binding).dispose();
    },
    async listPermissions(binding) {
      return clientFor(binding).listPermissions();
    },
    async listQuestions(binding) {
      return clientFor(binding).listQuestions();
    },
    async respondPermission(binding, permissionId, reply) {
      await clientFor(binding).respondPermission(binding.runtime.primarySessionRef.rawId, permissionId, reply);
    },
    async respondQuestion(binding, questionId, answers) {
      await clientFor(binding).respondQuestion(binding.runtime.primarySessionRef.rawId, questionId, answers);
    },
    async rejectQuestion(binding, questionId) {
      await clientFor(binding).rejectQuestion(binding.runtime.primarySessionRef.rawId, questionId);
    }
  };
}

function buildPilotPrompt(task: { id: string; stage?: string }, requirement: string, worktreePath: string): string {
  const workspace = buildVelaArtifactWorkspace(task.id);
  return [
    "Vela Pilot 任务契约:",
    `Vela task id: ${task.id}`,
    `当前阶段: ${task.stage ?? "planning"}`,
    "当前 OpenCode cwd 是任务仓库 worktree。把 cwd 当作仓库根目录。",
    `必须写入的计划文件，相对 cwd: ${workspace.files.plan}`,
    "",
    "规划阶段规则:",
    "- 全程用中文和用户交流、提问、写计划和总结。",
    "- 当前阶段只做需求理解、仓库探索、必要澄清和计划 artifact；不要编辑产品源码、测试、依赖、package manifest、lockfile 或仓库配置。",
    "- 规划阶段唯一可推进结果是：调用 OpenCode 原生 `question` 工具澄清阻塞决策，或创建/更新 `.vela/plan.md` 并在可执行时追加 `<!-- vela:plan-ready -->`。",
    "- 如果需求仍有会改变产品语义、用户可见行为、公开契约或验收的歧义，必须调用 OpenCode 原生 `question` 工具。多个已知阻塞决策可以一次问一组短而聚焦的问题。",
    "- 提问必须面向 PM：问产品语义、验收标准、政策取舍、UX 文案/位置、权限/隐私/安全边界、兼容性和失败/空状态。",
    "- 不要问 PM 选择后端路由名、数据库/表/字段/迁移形状、框架 API、controller/model/service 组织或测试实现方式；这些工程决策由 agent 根据仓库约束推断，并记录到 `.vela/plan.md` 的技术假设或 `[仓库约束]` 证据。",
    "- 如果 API/DB/路由选择确实会改变公开契约或用户可见行为，把它翻译成产品问题再问，不要直接问实现细节。",
    "- 会改变公开契约、权限、默认值、展示或验收的假设不能作为 plan-ready；必须继续用 `question` 澄清，或把计划保持为未 ready 草案。",
    `- 如果不需要提问，必须创建或更新 \`${workspace.files.plan}\`。不要只在 assistant 回复中输出计划。`,
    `- 只使用相对路径 \`${workspace.files.plan}\` 写计划；不要使用绝对路径。`,
    "- 计划文件是 worktree-local `.vela/` 运行态 artifact，不是源码文件。不要创建嵌套 `.vela/tasks/<taskId>` artifact 目录。",
    `- 计划必须用中文，路径固定为 \`${workspace.files.plan}\`，并包含任务阅读、任务理解、决策来源清单、低风险假设、精确文件、checkbox 步骤、验证命令和预期结果、风险、非目标、验收行为。`,
    "- 不要问是否写计划。仍有阻塞歧义就用 `question`；没有阻塞歧义就直接写计划 artifact。",
    "- 调用计划后置 `question` 前必须确认 `.vela/plan.md` 已包含 `<!-- vela:plan-ready -->`；没有 ready marker 时绝不能出现 `执行计划` 选项。",
    "- 如果还没写入 `.vela/plan.md`，不要说计划已经生成或等待用户确认。",
    "",
    "用户需求:",
    requirement
  ].join("\n");
}

function writeVelaAgentMode(worktreePath: string, mode: { agent: string; taskId: string }) {
  const markerPath = resolve(worktreePath, ".vela", "agent-mode.json");
  mkdirSync(dirname(markerPath), { recursive: true });
  writeFileSync(markerPath, `${JSON.stringify(mode, null, 2)}\n`);
}

async function promptAsyncWithOpenCodeModel(
  client: OpenCodeHttpClient,
  sessionId: string,
  input: PromptAsyncInput,
  model: OpenCodePromptModelRef | undefined,
  verify: { timeoutMs: number; intervalMs: number }
) {
  await client.promptAsync(sessionId, model ? { ...input, model } : input);
  await verifyPlanningPromptResult(client, sessionId, verify);
}

async function verifyPlanningPromptResult(client: OpenCodeHttpClient, sessionId: string, verify: { timeoutMs: number; intervalMs: number }) {
  if (verify.timeoutMs <= 0) {
    return;
  }
  const deadline = Date.now() + verify.timeoutMs;
  while (Date.now() <= deadline) {
    const status = await client.getSessionStatus().catch(() => undefined);
    const sessionStatus = status?.[sessionId];
    let messageReadError: unknown;
    const messages = await client.getSessionMessages(sessionId).catch((error) => {
      messageReadError = error;
      return undefined;
    });
    if (!Array.isArray(messages)) {
      if (sessionStatus?.type === "idle") {
        throw new Error(`OpenCode planning prompt messages were unavailable after completion: ${formatUnknownError(messageReadError)}`);
      }
      await sleep(Math.min(verify.intervalMs, Math.max(0, deadline - Date.now())));
      continue;
    }
    const assistant = [...messages].reverse().find((message) => message.info?.role === "assistant");
    if (assistant && hasVisibleMessageContent(assistant.parts)) {
      return;
    }
    if (assistant && sessionStatus?.type === "idle") {
      throw new Error("OpenCode planning prompt completed with an empty assistant response.");
    }
    await sleep(Math.min(verify.intervalMs, Math.max(0, deadline - Date.now())));
  }
  throw new Error("OpenCode planning prompt did not produce an assistant response before timeout.");
}

function hasVisibleMessageContent(parts: unknown[] | undefined): boolean {
  return Array.isArray(parts) && parts.some((part) => {
    if (!part || typeof part !== "object") {
      return false;
    }
    const value = part as { text?: unknown; content?: unknown };
    return (typeof value.text === "string" && value.text.trim().length > 0) || (typeof value.content === "string" && value.content.trim().length > 0);
  });
}

function formatUnknownError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function ensureDatabaseDirectory(databasePath: string): void {
  if (databasePath === ":memory:") {
    return;
  }

  mkdirSync(dirname(resolve(databasePath)), { recursive: true });
}

function parsePort(value: string | undefined, fallback: number): number {
  const port = Number(value);
  return Number.isInteger(port) && port >= 0 ? port : fallback;
}

function parseNonNegativeInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

function runPrepareCommand(command: string, cwd: string, env: ApiServerEnv): void {
  const result = spawnSync(command, {
    cwd,
    shell: true,
    encoding: "utf8",
    env: { ...process.env, ...env }
  });

  if (result.status !== 0) {
    throw new Error(`VELA_WORKTREE_PREPARE_COMMAND failed (${result.status ?? "signal"}): ${result.stderr || result.stdout || command}`);
  }
}

function runGit(cwd: string, args: string[]) {
  return runCapturedCommand("git", cwd, args);
}

function runGh(cwd: string, args: string[]) {
  return runCapturedCommand("gh", cwd, args);
}

function runCapturedCommand(command: string, cwd: string, args: string[]) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || result.stdout || result.error?.message || "unknown error"}`);
  }
  return { stdout: result.stdout ?? "" };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startApiServer()
    .then(({ app, host, port }) => {
      console.log(`Vela API listening on http://${host}:${port}`);
      console.log(renderRuntimeStatusReport(runtimeStatusFromEnv(process.env)));
      let closing = false;
      const close = (signal: NodeJS.Signals) => {
        if (closing) {
          return;
        }
        closing = true;
        app
          .close()
          .then(() => {
            process.exitCode = 0;
          })
          .catch((error: unknown) => {
            console.error(error);
            process.exitCode = 1;
          })
          .finally(() => {
            process.exit(process.exitCode ?? 0);
          });
      };
      process.once("SIGINT", close);
      process.once("SIGTERM", close);
    })
    .catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
}
