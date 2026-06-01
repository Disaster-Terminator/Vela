#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { resolveApiBaseUrl } from "./track-task.mjs";

const defaultRequirement = "文章详情页新增字数统计，并展示预计阅读时间。";
const terminalFailureStages = new Set(["failed", "cancelled"]);
const acceptedCompletionStages = new Set(["pr_ready", "pr_created", "needs_repair", "needs_plan_revision"]);

/**
 * @param {string[]} argv
 */
export function parseLiveSmokeArgs(argv = []) {
  const valueAfter = (flag) => {
    const index = argv.indexOf(flag);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  return {
    apiBaseUrl: valueAfter("--api"),
    help: argv.includes("--help") || argv.includes("-h"),
    createPr: argv.includes("--create-pr"),
    autoRuntimeQuestions: argv.includes("--auto-runtime-questions"),
    forceExistingTask: argv.includes("--force-existing-task"),
    taskId: valueAfter("--task"),
    requirement: valueAfter("--requirement") ?? defaultRequirement,
    timeoutMs: Math.max(1_000, Number.parseInt(valueAfter("--timeout-ms") ?? "900000", 10) || 900000),
    intervalMs: Math.max(500, Number.parseInt(valueAfter("--interval-ms") ?? "2000", 10) || 2000),
    permissionReply: normalizePermissionReply(valueAfter("--permission-reply"))
  };
}

/**
 * @param {{
 *   apiBaseUrl?: string;
 *   taskId?: string;
 *   requirement?: string;
 *   createPr?: boolean;
 *   autoRuntimeQuestions?: boolean;
 *   forceExistingTask?: boolean;
 *   permissionReply?: "once" | "always" | "reject";
 *   timeoutMs?: number;
 *   intervalMs?: number;
 *   fetchImpl?: typeof fetch;
 * }} [options]
 */
export async function runLiveP0Smoke({
  apiBaseUrl,
  taskId,
  requirement = defaultRequirement,
  createPr = false,
  autoRuntimeQuestions = false,
  forceExistingTask = false,
  permissionReply,
  timeoutMs = 900_000,
  intervalMs = 2_000,
  fetchImpl = fetch
} = {}) {
  const baseUrl = (apiBaseUrl ?? resolveApiBaseUrl([], process.env)).replace(/\/+$/, "");
  const task = taskId
    ? (await requestJson(fetchImpl, "GET", `${baseUrl}/api/tasks/${encodeURIComponent(taskId)}`)).task
    : (await requestJson(fetchImpl, "POST", `${baseUrl}/api/tasks`, { requirement })).task;
  const id = requireString(task?.id, "task.id");
  const existingTaskRequiresGuard = Boolean(taskId && !forceExistingTask);

  let snapshot = await waitForTaskProgress({
    fetchImpl,
    baseUrl,
    taskId: id,
    timeoutMs,
    intervalMs,
    autoRuntimeQuestions,
    existingTaskRequiresGuard,
    permissionReply
  });

  if (!acceptedCompletionStages.has(snapshot.task?.stage)) {
    throw new Error(
      `Task did not reach pr_ready, needs_repair, or needs_plan_revision before timeout; current stage is ${String(snapshot.task?.stage ?? "unknown")}.`
    );
  }

  if (createPr && snapshot.task?.stage !== "pr_created") {
    if (snapshot.task?.stage !== "pr_ready") {
      throw new Error(`Task reached ${String(snapshot.task?.stage ?? "unknown")}; not creating a PR until delivery evidence passes.`);
    }
    assertMayMutateExistingTask(existingTaskRequiresGuard, "create PR");
    await requestJson(fetchImpl, "POST", `${baseUrl}/api/tasks/${encodeURIComponent(id)}/pr`, {
      title: `Vela live smoke: ${snapshot.task?.title ?? requirement}`,
      body: "Created by Vela live P0 smoke command."
    });
    snapshot = await requestJson(fetchImpl, "GET", `${baseUrl}/api/tasks/${encodeURIComponent(id)}/snapshot`);
  }

  const diff = snapshot.diff ?? (await optionalJson(fetchImpl, `${baseUrl}/api/tasks/${encodeURIComponent(id)}/diff`, { files: [], source: "unknown" }));
  const logs = snapshot.logs ?? (await optionalJson(fetchImpl, `${baseUrl}/api/tasks/${encodeURIComponent(id)}/logs`, { lines: [] }));

  return {
    ok: true,
    apiBaseUrl: baseUrl,
    taskId: id,
    stage: requireString(snapshot.task?.stage, "snapshot.task.stage"),
    runtime: snapshot.runtime?.status ?? "none",
    artifacts: Array.isArray(snapshot.artifacts) ? [...new Set(snapshot.artifacts.map((artifact) => artifact?.kind).filter(Boolean))] : [],
    diff: {
      files: Array.isArray(diff.files) ? diff.files.map(String) : [],
      source: typeof diff.source === "string" ? diff.source : "unknown"
    },
    verify: {
      status: snapshot.verify?.status ?? "missing",
      commands: Array.isArray(snapshot.verify?.commands)
        ? snapshot.verify.commands.map((command) => ({
            command: String(command?.command ?? ""),
            status: String(command?.status ?? "")
          }))
        : []
    },
    pr: {
      status: snapshot.pr?.status ?? "not_ready",
      url: typeof snapshot.pr?.url === "string" ? snapshot.pr.url : null
    },
    logs: {
      lineCount: Array.isArray(logs.lines) ? logs.lines.length : Array.isArray(logs.events) ? logs.events.length : 0
    }
  };
}

export function formatLiveP0SmokeSummary(summary) {
  return [
    "Vela live P0 smoke",
    `ok: ${summary.ok}`,
    `api: ${summary.apiBaseUrl}`,
    `taskId: ${summary.taskId}`,
    `stage: ${summary.stage}`,
    `runtime: ${summary.runtime}`,
    `artifacts: ${summary.artifacts.join(", ")}`,
    `diff.files: ${summary.diff.files.join(", ") || "(none)"}`,
    `diff.source: ${summary.diff.source}`,
    `verify: ${summary.verify.status}`,
    `verify.commands: ${summary.verify.commands.map((command) => `${command.command}=${command.status}`).join(", ") || "(none)"}`,
    `pr: ${summary.pr.status}`,
    `pr.url: ${summary.pr.url ?? "(none)"}`,
    `logs.lines: ${summary.logs.lineCount}`
  ].join("\n");
}

async function waitForTaskProgress({ fetchImpl, baseUrl, taskId, timeoutMs, intervalMs, autoRuntimeQuestions, existingTaskRequiresGuard, permissionReply }) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    const snapshot = await requestJson(fetchImpl, "GET", `${baseUrl}/api/tasks/${encodeURIComponent(taskId)}/snapshot`);
    const stage = snapshot.task?.stage;
    if (terminalFailureStages.has(stage)) {
      const detail = await latestTaskFailureDetail(fetchImpl, baseUrl, taskId);
      throw new Error(`Task entered terminal failure stage ${stage}${detail ? `: ${detail}` : ""}.`);
    }
    if (acceptedCompletionStages.has(stage)) {
      return snapshot;
    }

    if (stage === "clarifying") {
      assertRuntimeConfigured(snapshot);
      const question = activeClarificationQuestion(snapshot);
      if (question) {
        assertMayMutateExistingTask(existingTaskRequiresGuard, "answer clarification");
        await requestJson(fetchImpl, "POST", `${baseUrl}/api/tasks/${encodeURIComponent(taskId)}/clarifications`, {
          answers: clarificationAnswers(question)
        });
        continue;
      }
    }

    const permission = pendingPermission(snapshot);
    if (permission) {
      const unsafeReason = unsafeAutoPermissionReason(permission);
      if (unsafeReason) {
        throw new Error(`Refusing to auto-approve permission ${permission.id}: ${unsafeReason}. Answer it in the UI after review.`);
      }
      if (!permissionReply) {
        throw new Error(
          `Task is waiting for permission ${permission.id}; rerun with --permission-reply once|always|reject or answer it in the UI.`
        );
      }
      assertMayMutateExistingTask(existingTaskRequiresGuard, "answer permission");
      await requestJson(fetchImpl, "POST", `${baseUrl}/api/tasks/${encodeURIComponent(taskId)}/permissions`, {
        permissionId: permission.id,
        reply: permissionReply
      });
      continue;
    }

    const question = activeRuntimeQuestion(snapshot);
    if (question) {
      if (!autoRuntimeQuestions) {
        throw new Error(`Task is waiting for runtime question ${question.questionId}; answer it in the UI or rerun with --auto-runtime-questions.`);
      }
      assertMayMutateExistingTask(existingTaskRequiresGuard, "answer runtime question");
      await requestJson(fetchImpl, "POST", `${baseUrl}/api/tasks/${encodeURIComponent(taskId)}/questions`, {
        questionId: question.questionId,
        answers: runtimeQuestionAnswers(question)
      });
      continue;
    }

    if (stage === "waiting_user") {
      assertMayMutateExistingTask(existingTaskRequiresGuard, "accept plan");
      await requestJson(fetchImpl, "POST", `${baseUrl}/api/tasks/${encodeURIComponent(taskId)}/plan/accept`);
      continue;
    }

    if (stage === "executing" && snapshot.controls?.canRun) {
      assertRuntimeConfigured(snapshot);
      assertMayMutateExistingTask(existingTaskRequiresGuard, "run task");
      await requestJson(fetchImpl, "POST", `${baseUrl}/api/tasks/${encodeURIComponent(taskId)}/run`);
      continue;
    }

    await sleep(Math.min(intervalMs, Math.max(0, deadline - Date.now())));
  }

  return requestJson(fetchImpl, "GET", `${baseUrl}/api/tasks/${encodeURIComponent(taskId)}/snapshot`);
}

async function latestTaskFailureDetail(fetchImpl, baseUrl, taskId) {
  const events = await optionalJson(fetchImpl, `${baseUrl}/api/tasks/${encodeURIComponent(taskId)}/events`, { events: [] });
  const errorEvent = Array.isArray(events.events)
    ? [...events.events].reverse().find((event) => event?.type === "error" || typeof event?.payload?.code === "string")
    : undefined;
  if (!errorEvent) {
    return "";
  }
  const code = typeof errorEvent.payload?.code === "string" ? errorEvent.payload.code : "";
  const message = typeof errorEvent.payload?.message === "string" ? errorEvent.payload.message : "";
  return [code, message].filter(Boolean).join(" - ");
}

export function activeClarificationQuestion(snapshot) {
  return transcriptQuestions(snapshot).find((question) => question.answerMode === "clarification") ?? null;
}

export function activeRuntimeQuestion(snapshot) {
  return transcriptQuestions(snapshot).find((question) => question.answerMode !== "clarification") ?? null;
}

export function clarificationAnswers(question) {
  return question.questions
    .filter((item) => typeof item.slot === "string" && item.slot.length > 0)
    .map((item) => ({ slot: item.slot, value: preferredAnswer(item) }));
}

export function runtimeQuestionAnswers(question) {
  return question.questions.map((item) => [preferredAnswer(item)]);
}

function transcriptQuestions(snapshot) {
  return Array.isArray(snapshot?.transcript) ? snapshot.transcript.map((entry) => entry?.question).filter(Boolean) : [];
}

function preferredAnswer(item) {
  const options = Array.isArray(item.options) ? item.options : [];
  const recommended = options.find((option) => option?.recommended || /推荐/.test(option?.description ?? ""));
  return String(recommended?.label ?? options[0]?.label ?? "继续");
}

function pendingPermission(snapshot) {
  const permissions = Array.isArray(snapshot?.permissions) ? snapshot.permissions : [];
  return permissions[0] ?? null;
}

function unsafeAutoPermissionReason(permission) {
  const text = [permission.title, permission.command, permission.risk, ...(Array.isArray(permission.patterns) ? permission.patterns : [])]
    .filter((value) => typeof value === "string")
    .join("\n");
  if (/\b(?:npm|pnpm|yarn)\s+(?:install|i|add)\b/i.test(text)) {
    return "dependency installation is outside the task execution policy";
  }
  if (/\bpackage(?:-lock)?\.json\b|\bpnpm-lock\.yaml\b|\byarn\.lock\b/i.test(text)) {
    return "package manifest or lockfile changes require explicit human review";
  }
  return null;
}

function assertRuntimeConfigured(snapshot) {
  if (snapshot.runtime) {
    return;
  }
  throw new Error(
    [
      "Task has no runtime binding, so it cannot progress to execution.",
      "Restart the Vela API with VELA_SANDBOX_REPO_PATH, VELA_WORKTREE_ROOT, and VELA_OPENCODE_SERVER_URL configured.",
      "If using pnpm filtered scripts, relative VELA_WORKTREE_ROOT resolves from VELA_PROJECT_ROOT or INIT_CWD."
    ].join(" ")
  );
}

function assertMayMutateExistingTask(blocked, action) {
  if (!blocked) {
    return;
  }
  throw new Error(
    `Refusing to ${action} for an existing task without --force-existing-task. Omit --task to create a fresh smoke task, or add --force-existing-task after checking the task is safe to advance.`
  );
}

/**
 * @param {typeof fetch} fetchImpl
 * @param {"GET" | "POST"} method
 * @param {string} url
 * @param {unknown} [payload]
 */
async function requestJson(fetchImpl, method, url, payload = undefined) {
  const response = await fetchImpl(url, {
    method,
    ...(payload === undefined
      ? {}
      : {
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload)
        })
  });
  const text = await response.text();
  const body = text ? JSON.parse(text) : {};
  if (!response.ok) {
    throw new Error(`${method} ${url} failed ${response.status}: ${body?.error ?? text}`);
  }
  return body;
}

async function optionalJson(fetchImpl, url, fallback) {
  try {
    return await requestJson(fetchImpl, "GET", url);
  } catch {
    return fallback;
  }
}

function requireString(value, field) {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Live smoke missing string field: ${field}`);
  }
  return value;
}

function normalizePermissionReply(value) {
  return value === "once" || value === "always" || value === "reject" ? value : undefined;
}

function printHelp() {
  console.log(`Usage: pnpm run smoke:p0-live -- [--api <base-url>] [--task <id>] [--force-existing-task] [--create-pr] [--auto-runtime-questions] [--permission-reply once|always|reject]

Examples:
  pnpm run smoke:p0-live -- --api http://127.0.0.1:8787
  pnpm run smoke:p0-live -- --task <id> --force-existing-task --create-pr
`);
}

/**
 * @param {string[]} argv
 * @param {NodeJS.ProcessEnv} env
 */
async function main(argv = process.argv.slice(2), env = process.env) {
  const args = parseLiveSmokeArgs(argv);
  if (args.help) {
    printHelp();
    return;
  }
  const summary = await runLiveP0Smoke({
    apiBaseUrl: args.apiBaseUrl ?? resolveApiBaseUrl(argv, env),
    taskId: args.taskId,
    requirement: args.requirement,
    createPr: args.createPr,
    autoRuntimeQuestions: args.autoRuntimeQuestions,
    forceExistingTask: args.forceExistingTask,
    permissionReply: args.permissionReply,
    timeoutMs: args.timeoutMs,
    intervalMs: args.intervalMs
  });
  console.log(formatLiveP0SmokeSummary(summary));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
