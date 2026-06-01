#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const defaultHost = "127.0.0.1";
const defaultPort = "8787";

export function resolveApiBaseUrl(argv = [], env = process.env) {
  const apiIndex = argv.indexOf("--api");
  const cliValue = apiIndex >= 0 ? argv[apiIndex + 1] : undefined;
  const raw =
    cliValue?.trim() ||
    env.VELA_API_BASE_URL?.trim() ||
    `http://${env.VELA_API_HOST?.trim() || defaultHost}:${env.VELA_API_PORT?.trim() || defaultPort}`;
  return raw.replace(/\/+$/, "");
}

export function selectTask(tasks, explicitTaskId) {
  if (!Array.isArray(tasks)) {
    return null;
  }
  if (explicitTaskId) {
    return tasks.find((task) => task?.id === explicitTaskId) ?? null;
  }
  return [...tasks].sort((left, right) => timestamp(right?.updatedAt) - timestamp(left?.updatedAt))[0] ?? null;
}

export function buildTaskReport(input) {
  const snapshot = input.snapshot ?? {};
  const task = snapshot.task ?? input.task ?? {};
  const errors = Array.isArray(input.errors) ? input.errors : [];
  const runtime = snapshot.runtime ?? null;
  const controls = snapshot.controls ?? {};
  const permissions = input.permissions?.permissions ?? snapshot.permissions ?? [];
  const pendingQuestions = pendingQuestionEntries(snapshot.transcript);
  const events = input.events?.events ?? snapshot.events ?? [];
  const diff = input.diff ?? snapshot.diff ?? {};
  const logs = logLines(input.logs, snapshot.logs).slice(-12);
  const artifacts = Array.isArray(snapshot.artifacts) ? snapshot.artifacts : [];

  const lines = [
    `task: ${task.id ?? "(unknown)"}`,
    `title: ${task.title ?? "(untitled)"}`,
    `stage: ${task.stage ?? "(unknown)"}`,
    `runtime: ${runtime?.status ?? "none"}`,
    `runtime binding: ${runtime ? "ready" : "missing"}`,
    `updated: ${task.updatedAt ?? "(unknown)"}`,
    `worktree branch: ${runtime?.worktree?.branch ?? "none"}`,
    `controls: ${compactJson(controls)}`,
    `data warnings: ${errors.length}`,
    "",
    `pending questions: ${pendingQuestions.length}`
  ];

  for (const error of errors) {
    lines.push(`- ${error.name}: ${error.message}`);
  }
  if (!runtime) {
    lines.push("- This task cannot continue through OpenCode runtime controls until it is created with runtime binding.");
  }

  for (const question of pendingQuestions) {
    lines.push(`- ${question.questionId}`);
    for (const item of question.questions) {
      const options = item.options?.map((option) => option.label).filter(Boolean).join(" | ");
      lines.push(`  ${item.header ? `${item.header}: ` : ""}${item.question}${options ? ` [${options}]` : ""}${item.multiple ? " (multiple)" : ""}`);
    }
  }

  lines.push("", `pending permissions: ${permissions.length}`);
  for (const permission of permissions) {
    lines.push(`- ${permission.id ?? permission.permissionId ?? "(unknown)"} ${permission.title ?? ""}`.trim());
    const patterns = Array.isArray(permission.patterns) ? permission.patterns : [];
    if (patterns.length > 0) {
      lines.push(`  patterns: ${patterns.join(", ")}`);
    }
  }

  lines.push("", `artifacts: ${artifacts.length}`);
  for (const artifact of artifacts.slice(-8)) {
    lines.push(`- ${artifact.kind ?? "(unknown)"} ${artifact.status ?? ""} ${artifact.id ?? ""}`.trim());
  }

  const files = Array.isArray(diff.files) ? diff.files : [];
  lines.push("", `diff files: ${files.length}`);
  for (const file of files.slice(0, 20)) {
    lines.push(`- ${file}`);
  }
  if (files.length > 20) {
    lines.push(`... ${files.length - 20} more`);
  }

  lines.push("", "recent events:");
  for (const event of events.slice(-12)) {
    lines.push(`- ${[event.createdAt, event.stage, event.type, eventDetail(event)].filter(Boolean).join(" ")}`.trim());
  }

  lines.push("", "log tail:");
  for (const line of logs) {
    lines.push(`- ${line}`);
  }

  return lines.join("\n");
}

function eventDetail(event) {
  const payload = event?.payload && typeof event.payload === "object" ? event.payload : {};
  const subtype = typeof payload.subtype === "string" ? payload.subtype : "";
  const code = typeof payload.code === "string" ? payload.code : "";
  const message = typeof payload.message === "string" ? payload.message : "";
  const detail = [subtype, code].filter(Boolean).join("/");
  if (!message) {
    return detail;
  }
  return [detail, message].filter(Boolean).join(": ");
}

export async function loadTaskInspection({ apiBaseUrl, taskId, fetchImpl = fetch }) {
  const task = taskId ? await fetchJson(fetchImpl, `${apiBaseUrl}/api/tasks/${encodeURIComponent(taskId)}`).then((body) => body.task) : await loadLatestTask(apiBaseUrl, fetchImpl);
  if (!task) {
    throw new Error(taskId ? `Task not found: ${taskId}` : "No active tasks found");
  }

  const encodedTaskId = encodeURIComponent(task.id);
  const snapshot = await fetchJson(fetchImpl, `${apiBaseUrl}/api/tasks/${encodedTaskId}/snapshot`);
  const [events, logs, permissions, diff] = await Promise.all([
    fetchOptionalJson(fetchImpl, `${apiBaseUrl}/api/tasks/${encodedTaskId}/events`, "events", { events: [] }),
    fetchOptionalJson(fetchImpl, `${apiBaseUrl}/api/tasks/${encodedTaskId}/logs`, "logs", { text: "", events: [] }),
    fetchOptionalJson(fetchImpl, `${apiBaseUrl}/api/tasks/${encodedTaskId}/permissions`, "permissions", { permissions: [] }),
    fetchOptionalJson(fetchImpl, `${apiBaseUrl}/api/tasks/${encodedTaskId}/diff`, "diff", snapshot.diff ?? { files: [], unifiedDiff: "" })
  ]);
  const errors = [events, logs, permissions, diff].flatMap((result) => result.error ? [result.error] : []);

  return {
    task,
    snapshot,
    events: events.value,
    logs: logs.value,
    permissions: permissions.value,
    diff: diff.value,
    errors
  };
}

async function loadLatestTask(apiBaseUrl, fetchImpl) {
  const body = await fetchJson(fetchImpl, `${apiBaseUrl}/api/tasks?view=active`);
  return selectTask(body.tasks);
}

async function fetchJson(fetchImpl, url) {
  const response = await fetchImpl(url);
  const text = await response.text();
  const body = text ? parseJson(text, url) : {};
  if (!response.ok) {
    const message = body?.error ? `${body.error}` : response.statusText;
    throw new Error(`${url} failed ${response.status}: ${message}`);
  }
  return body;
}

async function fetchOptionalJson(fetchImpl, url, name, fallback) {
  try {
    return { value: await fetchJson(fetchImpl, url) };
  } catch (error) {
    return {
      value: fallback,
      error: {
        name,
        message: error instanceof Error ? error.message : String(error)
      }
    };
  }
}

function parseJson(text, url) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${url} returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function parseArgs(argv) {
  const taskIndex = argv.indexOf("--task");
  const latest = argv.includes("--latest");
  const watch = argv.includes("--watch");
  const json = argv.includes("--json");
  const help = argv.includes("--help") || argv.includes("-h");
  const intervalIndex = argv.indexOf("--interval");
  return {
    help,
    latest,
    watch,
    json,
    intervalMs: Math.max(500, Number.parseInt(argv[intervalIndex + 1] ?? "2000", 10) || 2000),
    taskId: taskIndex >= 0 ? argv[taskIndex + 1] : undefined
  };
}

function pendingQuestionEntries(transcript) {
  if (!Array.isArray(transcript)) {
    return [];
  }
  return transcript.map((entry) => entry?.question).filter(Boolean);
}

function logLines(apiLogs, snapshotLogs) {
  if (typeof apiLogs?.text === "string" && apiLogs.text.trim()) {
    return apiLogs.text.split(/\r?\n/).filter(Boolean);
  }
  if (Array.isArray(snapshotLogs?.lines)) {
    return snapshotLogs.lines;
  }
  return [];
}

function compactJson(value) {
  return JSON.stringify(value ?? {});
}

function timestamp(value) {
  const parsed = Date.parse(value ?? "");
  return Number.isFinite(parsed) ? parsed : 0;
}

function printHelp() {
  console.log(`Usage: pnpm run track-task -- [--latest] [--task <id>] [--api <base-url>] [--json] [--watch] [--interval <ms>]

Examples:
  pnpm run track-task -- --latest
  pnpm run track-task -- --task 075ba644-21ee-487b-9a56-43e65ded55f5
  VELA_API_BASE_URL=http://127.0.0.1:8787 pnpm run track-task -- --watch
`);
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const args = parseArgs(argv);
  if (args.help) {
    printHelp();
    return;
  }

  const apiBaseUrl = resolveApiBaseUrl(argv, env);
  do {
    const inspection = await loadTaskInspection({ apiBaseUrl, taskId: args.taskId });
    console.log(args.json ? JSON.stringify(inspection, null, 2) : buildTaskReport(inspection));
    if (!args.watch) {
      return;
    }
    console.log(`\n--- refresh in ${args.intervalMs}ms ---\n`);
    await sleep(args.intervalMs);
  } while (args.watch);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
