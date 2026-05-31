#!/usr/bin/env node
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { resolveApiBaseUrl } from "./track-task.mjs";
import { clarificationAnswers, activeClarificationQuestion } from "./live-p0-smoke.mjs";

const defaultQuestionRequirement = "blocking smoke: OpenCode question mapping";
const defaultPermissionRequirement = "blocking smoke: OpenCode permission mapping";

export function parseLiveBlockingArgs(argv = [], env = process.env) {
  const valueAfter = (flag) => {
    const index = argv.indexOf(flag);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  return {
    apiBaseUrl: valueAfter("--api"),
    webBaseUrl: (valueAfter("--web") ?? env.VELA_WEB_BASE_URL ?? "http://127.0.0.1:5173").replace(/\/+$/, ""),
    projectRoot: valueAfter("--project-root") ?? env.VELA_PROJECT_ROOT ?? env.INIT_CWD ?? process.cwd(),
    worktreeRoot: valueAfter("--worktree-root"),
    questionRequirement: valueAfter("--question-requirement") ?? defaultQuestionRequirement,
    permissionRequirement: valueAfter("--permission-requirement") ?? defaultPermissionRequirement,
    help: argv.includes("--help") || argv.includes("-h")
  };
}

export async function runLiveBlockingSmoke({
  apiBaseUrl,
  webBaseUrl = "http://127.0.0.1:5173",
  projectRoot = process.cwd(),
  worktreeRoot,
  questionRequirement = defaultQuestionRequirement,
  permissionRequirement = defaultPermissionRequirement,
  fetchImpl = fetch
} = {}) {
  const baseUrl = (apiBaseUrl ?? resolveApiBaseUrl([], process.env)).replace(/\/+$/, "");
  const runtimeStatus = await requestJson(fetchImpl, "GET", `${baseUrl}/api/runtime/status`);
  if (runtimeStatus.mode !== "full_runtime") {
    throw new Error(`Blocking smoke needs full_runtime API; current mode is ${String(runtimeStatus.mode ?? "unknown")}.`);
  }

  const resolvedWorktreeRoot = worktreeRoot ?? runtimeStatus.worktreeRoot ?? ".vela/worktrees";
  const question = await seedQuestionTask({
    fetchImpl,
    baseUrl,
    projectRoot,
    worktreeRoot: resolvedWorktreeRoot,
    requirement: questionRequirement
  });
  const permission = await seedPermissionTask({
    fetchImpl,
    baseUrl,
    projectRoot,
    worktreeRoot: resolvedWorktreeRoot,
    requirement: permissionRequirement
  });

  return {
    ok: true,
    apiBaseUrl: baseUrl,
    webBaseUrl,
    question,
    permission
  };
}

export function formatLiveBlockingSmokeSummary(summary) {
  return [
    "Vela live blocking smoke",
    `ok: ${summary.ok}`,
    `api: ${summary.apiBaseUrl}`,
    `question.taskId: ${summary.question.taskId}`,
    `question.stage: ${summary.question.stage}`,
    `question.id: ${summary.question.questionId}`,
    `question.url: ${summary.webBaseUrl}/tasks/${summary.question.taskId}`,
    `permission.taskId: ${summary.permission.taskId}`,
    `permission.stage: ${summary.permission.stage}`,
    `permission.id: ${summary.permission.permissionId}`,
    `permission.url: ${summary.webBaseUrl}/tasks/${summary.permission.taskId}`
  ].join("\n");
}

async function seedQuestionTask({ fetchImpl, baseUrl, projectRoot, worktreeRoot, requirement }) {
  const task = await createRuntimeBoundTask({ fetchImpl, baseUrl, requirement });
  const directory = runtimeDirectoryForTask({ projectRoot, worktreeRoot, taskId: task.id });
  const injected = await requestJson(fetchImpl, "POST", `${baseUrl}/api/tasks/${encodeURIComponent(task.id)}/runtime-events`, {
    directory,
    payload: {
      type: "question.asked",
      properties: {
        id: `que_blocking_smoke_${task.id}`,
        sessionID: `pending-${task.id}`,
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
        ],
        tool: { callID: `call_question_${task.id}` }
      }
    }
  });
  const snapshot = await requestJson(fetchImpl, "GET", `${baseUrl}/api/tasks/${encodeURIComponent(task.id)}/snapshot`);
  const question = snapshot.blockingInteraction?.kind === "question" ? snapshot.blockingInteraction.question : null;
  if (!question || question.answerMode !== "runtime_question") {
    throw new Error("Question smoke did not produce an OpenCode runtime question blocking interaction.");
  }
  return {
    taskId: task.id,
    stage: snapshot.task?.stage,
    questionId: question.questionId,
    accepted: Boolean(injected.accepted)
  };
}

async function seedPermissionTask({ fetchImpl, baseUrl, projectRoot, worktreeRoot, requirement }) {
  const task = await createRuntimeBoundTask({ fetchImpl, baseUrl, requirement });
  const directory = runtimeDirectoryForTask({ projectRoot, worktreeRoot, taskId: task.id });
  const injected = await requestJson(fetchImpl, "POST", `${baseUrl}/api/tasks/${encodeURIComponent(task.id)}/runtime-events`, {
    directory,
    payload: {
      type: "permission.asked",
      properties: {
        id: `perm_blocking_smoke_${task.id}`,
        sessionID: `pending-${task.id}`,
        permission: "bash",
        patterns: ["git push"],
        always: ["git push *"],
        metadata: { command: "git push origin main" }
      }
    }
  });
  const snapshot = await requestJson(fetchImpl, "GET", `${baseUrl}/api/tasks/${encodeURIComponent(task.id)}/snapshot`);
  const permission = snapshot.blockingInteraction?.kind === "permission" ? snapshot.blockingInteraction.permission : null;
  if (!permission) {
    throw new Error("Permission smoke did not produce an OpenCode runtime permission blocking interaction.");
  }
  return {
    taskId: task.id,
    stage: snapshot.task?.stage,
    permissionId: permission.id,
    accepted: Boolean(injected.accepted)
  };
}

async function createRuntimeBoundTask({ fetchImpl, baseUrl, requirement }) {
  const created = await requestJson(fetchImpl, "POST", `${baseUrl}/api/tasks`, { requirement });
  const task = created.task;
  const id = requireString(task?.id, "task.id");
  const deadline = Date.now() + 30_000;
  while (Date.now() <= deadline) {
    const snapshot = await requestJson(fetchImpl, "GET", `${baseUrl}/api/tasks/${encodeURIComponent(id)}/snapshot`);
    if (snapshot.runtime) {
      const question = activeClarificationQuestion(snapshot);
      if (snapshot.task?.stage === "clarifying" && question) {
        await requestJson(fetchImpl, "POST", `${baseUrl}/api/tasks/${encodeURIComponent(id)}/clarifications`, {
          answers: clarificationAnswers(question)
        });
        continue;
      }
      return { id };
    }
    if (snapshot.task?.stage !== "clarifying" && snapshot.task?.stage !== "waiting_user") {
      throw new Error(`Blocking smoke expected a runtime-bound task; got stage ${String(snapshot.task?.stage ?? "unknown")}.`);
    }
    const question = activeClarificationQuestion(snapshot);
    if (!question) {
      await sleep(500);
      continue;
    }
    await requestJson(fetchImpl, "POST", `${baseUrl}/api/tasks/${encodeURIComponent(id)}/clarifications`, {
      answers: clarificationAnswers(question)
    });
  }
  throw new Error("Created task did not expose a runtime binding before blocking smoke timeout.");
}

export function runtimeDirectoryForTask({ projectRoot, worktreeRoot, taskId }) {
  const root = worktreeRoot || ".vela/worktrees";
  return resolve(projectRoot, root, taskId);
}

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

function requireString(value, field) {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Live blocking smoke missing string field: ${field}`);
  }
  return value;
}

function printHelp() {
  console.log(`Usage: pnpm run smoke:blocking-live -- [--api <base-url>] [--web <web-url>] [--project-root <path>] [--worktree-root <path>]

Seeds one OpenCode-shaped question event and one permission event for frontend blocking UI checks.

Examples:
  pnpm run smoke:blocking-live -- --api http://127.0.0.1:8787 --web http://127.0.0.1:5173
`);
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const options = parseLiveBlockingArgs(argv, env);
  if (options.help) {
    printHelp();
    return;
  }
  const summary = await runLiveBlockingSmoke(options);
  console.log(formatLiveBlockingSmokeSummary(summary));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
