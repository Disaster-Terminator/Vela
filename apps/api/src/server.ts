import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
  buildPilotPrompt,
  buildPilotPermissionRules,
  createOpenCodeHttpClient,
  parseOpenCodeModelRef,
  resolveOpenCodeExecutionSession,
  toOpenCodeSessionModelRef,
  VELA_PILOT_AGENT,
  type OpenCodeHttpClient,
  type OpenCodePromptModelRef,
  type PromptAsyncInput
} from "@vela/opencode-runner";
import { createPullRequestArtifact, createPullRequestArtifactWithGh, githubRepoFromGitRemoteUrl, type GhRunner, type GitRunner } from "@vela/pr";
import { createRepoRunnerFromEnv } from "@vela/repo-runner";
import {
  buildApiApp,
  type BuildApiAppOptions,
  type RuntimeStatusCheck,
  type RuntimeStatusMode,
  type RuntimeStatusReport,
  type VelaRuntimeDeploymentMode
} from "./index.js";

export type ApiServerEnv = Record<string, string | undefined>;

export type StartApiServerInput = {
  env?: ApiServerEnv;
};

const defaultDatabasePath = resolve(dirname(fileURLToPath(import.meta.url)), "../../..", DEFAULT_VELA_RUNTIME_ROOT, "vela.db");

export function apiOptionsFromEnv(env: ApiServerEnv = process.env): BuildApiAppOptions {
  const databasePath = databasePathFromEnv(env);
  ensureDatabaseDirectory(databasePath);
  const runtimeStatus = runtimeStatusFromEnv(env);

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
    requireRuntime: runtimeStatus.requireRuntime,
    githubEnv: env,
    bindRuntime: runtimeBinderFromEnv(env),
    runtimeAdapter: runtimeAdapterFromEnv(env),
    createPr: createPrProviderFromEnv(env),
    exposeOpenCodeShell: env.VELA_EXPOSE_OPENCODE_SHELL === "1",
    exposeOpenCodeShellChrome: env.VELA_OPENCODE_SHELL_CHROME === "1",
    opencodeAppUrl: env.VELA_OPENCODE_APP_URL?.trim(),
    runtimeStatus,
    cleanupDeletedTask
  };
}

export function createPrProviderFromEnv(
  env: ApiServerEnv = process.env,
  deps: { gitRun?: GitRunner; ghRun?: GhRunner } = {}
): BuildApiAppOptions["createPr"] | undefined {
  const repo = githubRepoFromEnv(env);
  const provider = env.VELA_GITHUB_PR_PROVIDER?.trim() || env.VELA_PR_PROVIDER?.trim();
  if (provider === "disabled") return undefined;
  if (!repo && provider !== "gh") return undefined;
  const gitRun = deps.gitRun ?? runGit;
  const ghRun = deps.ghRun ?? runGh;
  const remote = env.VELA_GITHUB_REMOTE?.trim() || env.VELA_PR_REMOTE?.trim() || "origin";
  const configuredBase = env.VELA_GITHUB_BASE_BRANCH?.trim() || env.VELA_PR_BASE_BRANCH?.trim() || "main";
  const token = env.VELA_GITHUB_TOKEN?.trim();

  return async (input) => {
    const headBranch = input.request.headBranch || input.prHandoff?.headBranch || input.binding.worktree.branch;
    const baseBranch = input.request.baseBranch || input.prHandoff?.baseBranch || configuredBase;
    const title = input.request.title || (input.prHandoff ? prHandoffPublicTitle(input.prHandoff) : undefined) || input.task.title;
    const body = input.request.body || (input.prHandoff ? prHandoffPublicBody(input.prHandoff) : undefined);
    const commitSha = input.prHandoff?.commitSha || input.changeArtifact.headSha;
    const targetRepo = repo ?? githubRepoFromGitRemoteUrl(gitRun(input.binding.worktree.path, ["remote", "get-url", remote]).stdout);

    gitRun(input.binding.worktree.path, ["push", remote, headBranch]);
    if (provider === "token") {
      if (!repo) throw new Error("VELA_GITHUB_OWNER and VELA_GITHUB_REPO are required for token PR provider.");
      if (!token) throw new Error("VELA_GITHUB_TOKEN is required for token PR provider.");
      return createPullRequestArtifact({
        octokit: {
          async request(_route, request) {
            const response = await fetch(`https://api.github.com/repos/${request.owner}/${request.repo}/pulls`, {
              method: "POST",
              headers: {
                accept: "application/vnd.github+json",
                authorization: `Bearer ${token}`,
                "content-type": "application/json",
                "x-github-api-version": "2022-11-28"
              },
              body: JSON.stringify({
                head: request.head,
                base: request.base,
                title: request.title,
                ...(request.body === undefined ? {} : { body: request.body })
              })
            });
            const data = (await response.json().catch(() => ({}))) as { number?: number; html_url?: string };
            if (!response.ok) throw new Error(`GitHub PR create failed: ${response.status}`);
            if (typeof data.number !== "number" || typeof data.html_url !== "string") {
              throw new Error("GitHub PR create response did not include pull request metadata.");
            }
            return { data: { number: data.number, html_url: data.html_url } };
          }
        },
        owner: repo.owner,
        repo: repo.repo,
        headBranch,
        baseBranch,
        title,
        body,
        commitSha
      });
    }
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
  const host = env.VELA_API_HOST?.trim() || (runtimeDeploymentModeFromEnv(env) === "cloud-single-tenant" ? "0.0.0.0" : "127.0.0.1");
  const port = parsePort(env.VELA_API_PORT, 8787);

  await app.listen({ host, port });
  const address = app.server.address();
  const actualPort = address && typeof address !== "string" ? address.port : port;
  return { app, host, port: actualPort };
}

export function runtimeStatusFromEnv(env: ApiServerEnv = process.env): RuntimeStatusReport {
  const deploymentMode = runtimeDeploymentModeFromEnv(env);
  const cloudMode = deploymentMode === "cloud-single-tenant";
  const requireRuntime = env.VELA_REQUIRE_RUNTIME === "1" || cloudMode;
  const sandboxRepoPath = env.VELA_SANDBOX_REPO_PATH?.trim();
  const opencodeServerUrl = env.VELA_OPENCODE_SERVER_URL?.trim();
  const taskWorktreeRoot = env.VELA_WORKTREE_ROOT?.trim() || DEFAULT_VELA_TASK_WORKTREE_ROOT;
  const taskArtifactRoot = env.VELA_TASK_ARTIFACT_ROOT?.trim() || DEFAULT_VELA_TASK_ARTIFACT_ROOT;
  const opencodeProfileRoot = env.VELA_OPENCODE_PROFILE_ROOT?.trim() || DEFAULT_VELA_OPENCODE_PROFILE_ROOT;
  const liveRunRoot = env.VELA_LIVE_RUN_ROOT?.trim();
  const databasePath = databasePathFromEnv(env);
  const velaRuntimeRoot = databasePath && databasePath !== ":memory:" ? dirname(resolve(databasePath)) : undefined;
  const apiPublicUrl = env.VELA_API_PUBLIC_URL?.trim();
  const webPublicUrl = env.VELA_WEB_PUBLIC_URL?.trim();
  const opencodePublicUrl = env.VELA_OPENCODE_PUBLIC_URL?.trim();
  const opencodeServerPublicUrl = env.VELA_OPENCODE_SERVER_PUBLIC_URL?.trim();
  const allowedOrigins = parseCsv(env.VELA_ALLOWED_ORIGINS);
  const prProvider = prProviderStatusFromEnv(env);
  const sandboxRepoConfigured = Boolean(sandboxRepoPath);
  const opencodeServerConfigured = Boolean(opencodeServerUrl);
  const runtimeAdapterConfigured = opencodeServerConfigured;
  const missing = [
    ...(cloudMode && !apiPublicUrl ? ["VELA_API_PUBLIC_URL"] : []),
    ...(cloudMode && !webPublicUrl ? ["VELA_WEB_PUBLIC_URL"] : []),
    ...(cloudMode && !opencodePublicUrl ? ["VELA_OPENCODE_PUBLIC_URL"] : []),
    ...(cloudMode && allowedOrigins.length === 0 ? ["VELA_ALLOWED_ORIGINS"] : []),
    ...(cloudMode && !velaRuntimeRoot ? ["VELA_DATABASE_PATH"] : []),
    ...(requireRuntime && !sandboxRepoConfigured ? ["VELA_SANDBOX_REPO_PATH"] : []),
    ...(requireRuntime && !opencodeServerConfigured ? ["VELA_OPENCODE_SERVER_URL"] : []),
    ...(cloudMode && !prProvider.ok ? prProvider.missing : [])
  ];
  const mode: RuntimeStatusMode = missing.length > 0 ? "misconfigured" : sandboxRepoConfigured && runtimeAdapterConfigured ? "full_runtime" : "chat_only";
  const checks = runtimePreflightChecks({
    deploymentMode,
    databasePath,
    sandboxRepoPath,
    taskWorktreeRoot,
    taskArtifactRoot,
    opencodeProfileRoot,
    liveRunRoot,
    opencodeServerConfigured,
    apiPublicUrl,
    webPublicUrl,
    opencodePublicUrl,
    allowedOrigins,
    prProvider
  });
  const ready = mode === "full_runtime" && Object.values(checks).every((check) => check.ok);

  return {
    deploymentMode,
    ready,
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
    ...(opencodeServerPublicUrl ? { opencodeServerPublicUrl } : {}),
    ...(apiPublicUrl ? { apiPublicUrl } : {}),
    ...(webPublicUrl ? { webPublicUrl } : {}),
    ...(opencodePublicUrl ? { opencodePublicUrl } : {}),
    ...(allowedOrigins.length > 0 ? { allowedOrigins } : {}),
    checks,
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
    `Deployment mode: ${report.deploymentMode ?? "local"}`,
    `Ready: ${report.ready === true ? "yes" : "no"}`,
    `Runtime required: ${report.requireRuntime ? "yes" : "no"}`,
    `Sandbox repo: ${report.sandboxRepoPath ?? "(not configured)"}`,
    `Vela runtime root: ${report.velaRuntimeRoot ?? "(default)"}`,
    `Task worktree root: ${report.taskWorktreeRoot ?? report.worktreeRoot ?? "(default)"}`,
    `Task artifact root: ${report.taskArtifactRoot ?? ".vela"}`,
    `OpenCode profile root: ${report.opencodeProfileRoot ?? "(default)"}`,
    ...(report.liveRunRoot ? [`Live run root: ${report.liveRunRoot}`] : []),
    `OpenCode server: ${report.opencodeServerUrl ?? "(not configured)"}`,
    ...(report.opencodeServerPublicUrl ? [`OpenCode server public URL: ${report.opencodeServerPublicUrl}`] : []),
    ...(report.apiPublicUrl ? [`API public URL: ${report.apiPublicUrl}`] : []),
    ...(report.webPublicUrl ? [`Web public URL: ${report.webPublicUrl}`] : []),
    ...(report.opencodePublicUrl ? [`OpenCode public URL: ${report.opencodePublicUrl}`] : []),
    ...(report.allowedOrigins?.length ? [`Allowed origins: ${report.allowedOrigins.join(", ")}`] : []),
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

function runtimeDeploymentModeFromEnv(env: ApiServerEnv): VelaRuntimeDeploymentMode {
  return env.VELA_RUNTIME_MODE?.trim() === "cloud-single-tenant" ? "cloud-single-tenant" : "local";
}

function parseCsv(input?: string): string[] {
  return (input ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function runtimePreflightChecks(input: {
  deploymentMode: VelaRuntimeDeploymentMode;
  databasePath: string;
  sandboxRepoPath?: string;
  taskWorktreeRoot: string;
  taskArtifactRoot: string;
  opencodeProfileRoot: string;
  liveRunRoot?: string;
  opencodeServerConfigured: boolean;
  apiPublicUrl?: string;
  webPublicUrl?: string;
  opencodePublicUrl?: string;
  allowedOrigins: string[];
  prProvider: { ok: boolean; mode: string; reason?: string };
}): Record<string, RuntimeStatusCheck> {
  const cloudMode = input.deploymentMode === "cloud-single-tenant";
  return {
    database: checkWritableFileParent(input.databasePath),
    sandboxRepo: checkExistingDirectory(input.sandboxRepoPath),
    worktreeRoot: checkWritableDirectory(input.taskWorktreeRoot),
    artifactRoot: checkWritableDirectory(input.taskArtifactRoot),
    opencodeProfileRoot: checkWritableDirectory(input.opencodeProfileRoot),
    ...(input.liveRunRoot ? { liveRunRoot: checkWritableDirectory(input.liveRunRoot) } : {}),
    opencodeServer: input.opencodeServerConfigured ? { ok: true, mode: "configured" } : { ok: false, reason: "missing" },
    publicUrls:
      !cloudMode || (input.apiPublicUrl && input.webPublicUrl && input.opencodePublicUrl)
        ? { ok: true, ...(!cloudMode ? { mode: "local_optional" } : {}) }
        : { ok: false, reason: "missing" },
    allowedOrigins:
      !cloudMode || input.allowedOrigins.length > 0
        ? { ok: true, ...(!cloudMode ? { mode: "local_only" } : {}) }
        : { ok: false, reason: "missing" },
    prProvider: cloudMode
      ? { ok: input.prProvider.ok, mode: input.prProvider.mode, ...(input.prProvider.reason ? { reason: input.prProvider.reason } : {}) }
      : { ok: true, mode: input.prProvider.mode }
  };
}

function checkExistingDirectory(path?: string): RuntimeStatusCheck {
  if (!path) return { ok: false, reason: "missing" };
  if (!existsSync(path)) return { ok: false, reason: "missing" };
  try {
    accessSync(path, constants.R_OK | constants.W_OK);
    return { ok: true };
  } catch {
    return { ok: false, reason: "not_writable" };
  }
}

function checkWritableDirectory(path: string): RuntimeStatusCheck {
  if (!existsSync(path)) return { ok: false, reason: "missing" };
  try {
    accessSync(path, constants.R_OK | constants.W_OK);
    return { ok: true };
  } catch {
    return { ok: false, reason: "not_writable" };
  }
}

function checkWritableFileParent(path: string): RuntimeStatusCheck {
  if (path === ":memory:") return { ok: true, mode: "memory" };
  return checkWritableDirectory(dirname(resolve(path)));
}

function prProviderStatusFromEnv(env: ApiServerEnv): { ok: boolean; mode: string; missing: string[]; reason?: string } {
  const provider = env.VELA_GITHUB_PR_PROVIDER?.trim() || env.VELA_PR_PROVIDER?.trim();
  if (provider === "disabled") return { ok: true, mode: "disabled", missing: [] };
  if (provider === "token") {
    const missing = [
      ...(!env.VELA_GITHUB_TOKEN?.trim() ? ["VELA_GITHUB_TOKEN"] : []),
      ...(!env.VELA_GITHUB_OWNER?.trim() ? ["VELA_GITHUB_OWNER"] : []),
      ...(!env.VELA_GITHUB_REPO?.trim() ? ["VELA_GITHUB_REPO"] : [])
    ];
    return { ok: missing.length === 0, mode: "token", missing, ...(missing.length > 0 ? { reason: "missing" } : {}) };
  }
  const repo = githubRepoFromEnv(env);
  if (provider === "gh") return { ok: true, mode: "gh", missing: [] };
  return { ok: Boolean(repo), mode: repo ? "gh" : "disabled", missing: [] };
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
  const configuredModel = openCodeModelFromEnv(env);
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
        parts: [{ type: "text", text: buildPilotPrompt(task, requirement) }]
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

function openCodeModelFromEnv(env: ApiServerEnv): OpenCodePromptModelRef | undefined {
  const explicitOverride = parseOpenCodeModelRef(env.VELA_OPENCODE_MODEL);
  if (explicitOverride) {
    return explicitOverride;
  }

  return openCodeProfileModelFromEnv(env);
}

function openCodeProfileModelFromEnv(env: ApiServerEnv): OpenCodePromptModelRef | undefined {
  const profileRoot = env.VELA_OPENCODE_PROFILE_ROOT?.trim() || DEFAULT_VELA_OPENCODE_PROFILE_ROOT;
  const configPath = resolve(profileRoot, "xdg/config/opencode/opencode.json");
  let rawConfig: string;
  try {
    rawConfig = readFileSync(configPath, "utf8");
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }

  const parsed = JSON.parse(rawConfig) as unknown;
  if (!parsed || typeof parsed !== "object" || !("model" in parsed) || typeof parsed.model !== "string") {
    return undefined;
  }
  return parseOpenCodeModelRef(parsed.model);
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
