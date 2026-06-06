#!/usr/bin/env node
import { createRequire } from "node:module";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const defaultHost = "127.0.0.1";
const defaultPort = "8787";
const defaultProjectRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const maxEvidenceItems = 24;
const maxEvidenceLineLength = 260;
const maxSessionTextLength = 600;
const require = createRequire(import.meta.url);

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
  const localTrace = input.localTrace;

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

  if (localTrace) {
    lines.push("", "local trace:");
    lines.push(`task: ${localTrace.taskId ?? "(unknown)"}`);
    lines.push(`session: ${localTrace.sessionId ?? "(unknown)"}`);
    lines.push(`matched OpenCode logs: ${localTrace.matchedLogFiles.length}`);
    for (const file of localTrace.matchedLogFiles.slice(0, 6)) {
      lines.push(`- ${file}`);
    }
    if (localTrace.matchedLogFiles.length > 6) {
      lines.push(`... ${localTrace.matchedLogFiles.length - 6} more`);
    }
    lines.push(`plan path: ${localTrace.plan.path}`);
    lines.push(`plan exists: ${localTrace.plan.exists}`);
    lines.push(`plan ready: ${localTrace.plan.ready}`);
    if (localTrace.plan.heading) {
      lines.push(`plan heading: ${localTrace.plan.heading}`);
    }
    if (localTrace.openCodeProfile) {
      lines.push(
        `opencode workflow contract: ${localTrace.openCodeProfile.contract} exists=${localTrace.openCodeProfile.exists ? "yes" : "no"} path=${localTrace.openCodeProfile.path ?? "(missing)"}`
      );
    }
    if (hasAgentStageDiagnostics(localTrace.agentStageDiagnostics)) {
      const diagnostics = localTrace.agentStageDiagnostics;
      lines.push("agent stage diagnostics:");
      if (diagnostics.sessionCreatedAgent) {
        lines.push(`session created agent: ${diagnostics.sessionCreatedAgent}`);
      }
      if (diagnostics.buildPlanCommandAgents.length > 0) {
        lines.push(`build-plan command agent: ${diagnostics.buildPlanCommandAgents.join(", ")}`);
      }
      lines.push(`agent switch events: ${diagnostics.agentSwitchEvents}`);
      if (diagnostics.llmAgentsAfterCommand.length > 0) {
        lines.push(`LLM agents after command: ${diagnostics.llmAgentsAfterCommand.join(", ")}`);
      }
      if (diagnostics.globalDeniedTools.length > 0) {
        lines.push(`session global denied tools: ${diagnostics.globalDeniedTools.join(", ")}`);
      }
      if (diagnostics.globalDeniedToolsAfterCommand.length > 0) {
        lines.push(`post-build-plan denied tools: ${diagnostics.globalDeniedToolsAfterCommand.join(", ")}`);
      }
      lines.push(`planning contract in build request: ${diagnostics.planningContractInBuildRequest ? "yes" : "no"}`);
      for (const issue of diagnostics.mixedState) {
        lines.push(`mixed state: ${issue}`);
      }
      lines.push(`provider retry errors: ${diagnostics.providerRetryErrors.length}`);
      for (const error of diagnostics.providerRetryErrors.slice(0, 4)) {
        lines.push(`- ${error}`);
      }
    }
    lines.push(`question asked evidence: ${localTrace.questionAskedEvidence.length}`);
    lines.push(`question registry only: ${localTrace.questionRegistryLines.length}`);
    lines.push(`plan write permissions: ${localTrace.planWritePermissions.length}`);
    lines.push(`plan write denials: ${localTrace.planWriteDenials?.length ?? 0}`);
    lines.push(`permission denials: ${localTrace.permissionDenials.length}`);
    lines.push(`verification permission denials: ${localTrace.verificationCommandDenials?.length ?? 0}`);
    if (localTrace.openCodeSession) {
      lines.push("opencode session evidence:");
      lines.push(`assistant final text present: ${Boolean(localTrace.openCodeSession.finalAssistantText)}`);
      if (localTrace.openCodeSession.finalAssistantText) {
        lines.push(`assistant final text: ${localTrace.openCodeSession.finalAssistantText}`);
      }
      lines.push(`assistant text stop: ${localTrace.openCodeSession.assistantTextStop ? "yes" : "no"}`);
      lines.push(`tool counts: ${compactJson(localTrace.openCodeSession.toolCounts)}`);
      if (localTrace.openCodeSession.skills?.length > 0) {
        lines.push(`skills: ${localTrace.openCodeSession.skills.join(", ")}`);
      }
      if (localTrace.openCodeSession.timeline) {
        const timeline = localTrace.openCodeSession.timeline;
        if (timeline.firstPlanWrite) {
          lines.push(`first plan write: ${formatTimelineEntry(timeline.firstPlanWrite)}`);
        }
        if (timeline.firstTddSkill) {
          lines.push(`first TDD skill: ${formatTimelineEntry(timeline.firstTddSkill)}`);
        }
        if (timeline.firstSourceWrite) {
          lines.push(`first source write: ${formatTimelineEntry(timeline.firstSourceWrite)}`);
        }
        if (timeline.firstTestWrite) {
          lines.push(`first test write: ${formatTimelineEntry(timeline.firstTestWrite)}`);
        }
        if (timeline.firstBashVerification) {
          lines.push(`first bash verification: ${formatTimelineEntry(timeline.firstBashVerification)}`);
        }
      }
      if (localTrace.openCodeSession.toolDetails?.length > 0) {
        lines.push("tool details:");
        for (const detail of localTrace.openCodeSession.toolDetails) {
          lines.push(`- ${detail}`);
        }
      }
      if (localTrace.openCodeSession.blockingPlainText) {
        lines.push("blocking plain-text prompt: yes");
      }
      if (localTrace.openCodeSession.workflowFindings?.length > 0) {
        lines.push("workflow findings:");
        for (const finding of localTrace.openCodeSession.workflowFindings) {
          lines.push(`- ${finding}`);
        }
      }
      if (localTrace.openCodeSession.error) {
        lines.push(`opencode session evidence error: ${localTrace.openCodeSession.error}`);
      }
    }
    const findings = localTrace.diagnostics?.findings ?? [];
    if (findings.length > 0) {
      lines.push("diagnostic findings:");
      for (const finding of findings) {
        lines.push(`- ${finding}`);
      }
    }
    lines.push("recent local evidence:");
    for (const line of localTrace.relevantEvents.slice(-12)) {
      lines.push(`- ${line}`);
    }
  }

  return lines.join("\n");
}

export function parseTraceArg(value) {
  const cleaned = String(value ?? "").trim().replace(/^vela_trace=/, "");
  if (!cleaned) {
    return { taskId: undefined, sessionId: undefined };
  }
  const [taskId, sessionId] = cleaned.split(":", 2);
  return {
    taskId: taskId || undefined,
    sessionId: sessionId || undefined
  };
}

export function collectLocalTraceEvidence({ taskId, sessionId, projectRoot = defaultProjectRoot, logRoot, worktreeRoot } = {}) {
  const root = resolve(projectRoot);
  const resolvedLogRoot = resolve(root, logRoot ?? ".vela/opencode/xdg/data/opencode/log");
  const resolvedWorktreeRoot = resolve(root, worktreeRoot ?? ".vela/tasks");
  const planPath = taskId ? selectPlanPath(root, resolvedWorktreeRoot, taskId) : "";
  const planText = planPath && existsSync(planPath) ? readFileSync(planPath, "utf8") : "";
  const matchedLogs = [];
  const questionAskedEvidence = [];
  const questionRegistryLines = [];
  const permissionDenials = [];
  const planWritePermissions = [];
  const planWriteDenials = [];
  const verificationCommandPermissions = [];
  const verificationCommandDenials = [];
  const relevantEvents = [];
  const agentStageDiagnostics = createAgentStageDiagnostics();
  const inferredSessionIds = [];
  const needles = [taskId, sessionId].filter(Boolean);

  for (const filePath of listLogFiles(resolvedLogRoot)) {
    const text = readFileSync(filePath, "utf8");
    if (needles.length > 0 && !needles.some((needle) => text.includes(needle))) {
      continue;
    }
    matchedLogs.push(filePath);
    let activeSessionId;
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) {
        continue;
      }
      activeSessionId = updateActiveSessionId(activeSessionId, line);
      const traceLine = isTraceContextLine(line, { taskId, sessionId, activeSessionId });
      if (!traceLine) {
        continue;
      }
      if (isQuestionRegistryLine(line)) {
        pushEvidence(questionRegistryLines, line);
      } else if (isQuestionAskedEvidenceLine(line)) {
        pushEvidence(questionAskedEvidence, line);
      }
      if (line.includes("service=permission") && line.includes('"action":"deny"')) {
        pushEvidence(permissionDenials, line);
      }
      if (line.includes("service=permission") && line.includes("plan.md") && (line.includes("permission=edit") || line.includes("permission=write"))) {
        pushEvidence(planWritePermissions, line);
        if (line.includes('"action":"deny"')) {
          pushEvidence(planWriteDenials, line);
        }
      }
      if (isVerificationPermissionLine(line)) {
        pushEvidence(verificationCommandPermissions, line);
        if (line.includes('"action":"deny"')) {
          pushEvidence(verificationCommandDenials, line);
        }
      }
      if (isRelevantTraceLine(line, taskId, sessionId)) {
        pushEvidence(relevantEvents, line);
      }
      const lineSessionId = extractLineSessionId(line);
      if (lineSessionId && (sessionId ? lineSessionId === sessionId : traceLine)) {
        addUnique(inferredSessionIds, lineSessionId);
      }
      updateAgentStageDiagnostics(agentStageDiagnostics, line);
    }
  }
  const resolvedSessionId = sessionId ?? inferredSessionIds[0];
  finalizeAgentStageDiagnostics(agentStageDiagnostics);
  const diagnostics = buildLocalTraceDiagnostics({
    agentStageDiagnostics,
    planExists: Boolean(planText),
    planWriteDenials,
    planWritePermissions,
    verificationCommandDenials
  });

  return {
    taskId,
    sessionId: resolvedSessionId ?? sessionId,
    inferredSessionIds,
    matchedLogFiles: matchedLogs,
    plan: {
      path: planPath,
      exists: Boolean(planText),
      ready: planText.includes("<!-- vela:plan-ready -->"),
      heading: firstMarkdownHeading(planText)
    },
    openCodeProfile: inspectLocalOpenCodeWorkflowProfile(root),
    questionAskedEvidence,
    questionRegistryLines,
    permissionDenials,
    planWritePermissions,
    planWriteDenials,
    verificationCommandPermissions,
    verificationCommandDenials,
    relevantEvents,
    openCodeSession: collectOpenCodeSessionEvidence({ sessionId: resolvedSessionId, projectRoot: root }),
    agentStageDiagnostics,
    diagnostics
  };
}

export function collectOpenCodeSessionEvidence({ sessionId, projectRoot = defaultProjectRoot, dbPath } = {}) {
  if (!sessionId) {
    return undefined;
  }
  const resolvedDbPath = resolve(projectRoot, dbPath ?? ".vela/opencode/xdg/data/opencode/opencode.db");
  if (!existsSync(resolvedDbPath)) {
    return { dbPath: resolvedDbPath, error: "opencode db missing", toolCounts: {} };
  }

  let Database;
  try {
    Database = require(require.resolve("better-sqlite3", { paths: [join(projectRoot, "packages/storage"), projectRoot] }));
  } catch (error) {
    return {
      dbPath: resolvedDbPath,
      error: `better-sqlite3 unavailable: ${error instanceof Error ? error.message : String(error)}`,
      toolCounts: {}
    };
  }

  let db;
  try {
    db = new Database(resolvedDbPath, { readonly: true });
    const messages = db.prepare("SELECT id, data FROM message WHERE session_id = ? ORDER BY time_created ASC, id ASC").all(sessionId);
    const toolCounts = {};
    const toolDetails = [];
    const skills = [];
    const timeline = {};
    let finalAssistantText = "";
    let assistantTextStop = false;
    let sequence = 0;

    for (const message of messages) {
      const messageData = parseJsonValue(message.data);
      if (messageData?.role !== "assistant") {
        continue;
      }
      const parts = db.prepare("SELECT data FROM part WHERE session_id = ? AND message_id = ? ORDER BY time_created ASC, id ASC").all(sessionId, message.id);
      for (const part of parts) {
        const partData = parseJsonValue(part.data);
        sequence += 1;
        if (partData?.type === "tool") {
          toolCounts[partData.tool] = (toolCounts[partData.tool] ?? 0) + 1;
          recordOpenCodeToolEvidence(partData, { skills, timeline }, sequence);
          if (["invalid", "write", "edit", "question"].includes(String(partData.tool)) && toolDetails.length < 8) {
            toolDetails.push(summarizeToolPart(partData));
          }
        }
        if (partData?.type === "text" && typeof partData.text === "string") {
          finalAssistantText = truncateSessionText(partData.text);
          assistantTextStop = messageData.finish === "stop";
        }
      }
    }

    return {
      dbPath: resolvedDbPath,
      messageCount: messages.length,
      toolCounts,
      toolDetails,
      skills,
      timeline,
      workflowFindings: buildWorkflowFindings(timeline),
      finalAssistantText,
      assistantTextStop,
      blockingPlainText: Boolean(finalAssistantText && assistantTextStop && isBlockingPlainTextPrompt(finalAssistantText))
    };
  } catch (error) {
    return { dbPath: resolvedDbPath, error: error instanceof Error ? error.message : String(error), toolCounts: {} };
  } finally {
    db?.close();
  }
}

function inspectLocalOpenCodeWorkflowProfile(projectRoot) {
  const configDir = resolve(projectRoot, ".vela/opencode/xdg/config/opencode");
  const configPath = join(configDir, "opencode.json");
  if (!existsSync(configPath)) {
    return { exists: false, contract: "missing", path: undefined };
  }
  const config = parseJsonValue(readFileSync(configPath, "utf8"));
  const plugins = Array.isArray(config?.plugin) ? config.plugin.filter((item) => typeof item === "string") : [];
  const pluginPath = plugins.find((item) => /(?:^|\/)vela-workflow(?:\.([^/]+))?\.mjs$/.test(item.replace(/\\/g, "/")));
  if (!pluginPath) {
    return { exists: false, contract: "missing", path: undefined };
  }
  const normalized = pluginPath.replace(/\\/g, "/");
  const match = normalized.match(/(?:^|\/)vela-workflow(?:\.([^/]+))?\.mjs$/);
  const resolved = resolve(configDir, pluginPath);
  const exists = existsSync(resolved);
  const text = exists ? readFileSync(resolved, "utf8") : "";
  const marker = text.match(/const VELA_WORKFLOW_CONTRACT_ID = "([^"]+)"/)?.[1];
  return {
    exists,
    path: pluginPath,
    contract: marker ?? match?.[1] ?? "legacy"
  };
}

function selectPlanPath(root, resolvedWorktreeRoot, taskId) {
  const candidates = [
    join(resolvedWorktreeRoot, taskId, "worktree", ".vela/tasks", taskId, "plan.md"),
    join(resolvedWorktreeRoot, taskId, ".vela/tasks", taskId, "plan.md"),
    join(root, ".vela/worktrees", taskId, ".vela/tasks", taskId, "plan.md")
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0];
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

export async function loadTraceInspection({ apiBaseUrl, taskId, sessionId, fetchImpl = fetch, projectRoot = defaultProjectRoot }) {
  try {
    const inspection = await loadTaskInspection({ apiBaseUrl, taskId, fetchImpl });
    inspection.localTrace = collectLocalTraceEvidence({ taskId: inspection.task?.id ?? taskId, sessionId, projectRoot });
    return inspection;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const fallbackTask = {
      id: taskId,
      title: "(API task unavailable)",
      stage: "unknown",
      updatedAt: "(unknown)"
    };
    return {
      task: fallbackTask,
      snapshot: {
        task: fallbackTask,
        runtime: null,
        controls: {},
        transcript: [],
        artifacts: [],
        permissions: [],
        diff: { files: [], unifiedDiff: "" },
        logs: { lines: [] },
        events: []
      },
      events: { events: [] },
      logs: { text: "", events: [] },
      permissions: { permissions: [] },
      diff: { files: [], unifiedDiff: "" },
      errors: [{ name: "api", message }],
      localTrace: collectLocalTraceEvidence({ taskId, sessionId, projectRoot })
    };
  }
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

function parseJsonValue(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function truncateSessionText(text) {
  const normalized = String(text).replace(/\s+/g, " ").trim();
  if (normalized.length <= maxSessionTextLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxSessionTextLength)}... [truncated ${normalized.length - maxSessionTextLength} chars]`;
}

function summarizeToolPart(partData) {
  const input = partData.input ?? partData.args ?? partData.state?.input ?? partData.state?.args ?? {};
  const filePath = input.filePath ?? input.path ?? input.file ?? input.target;
  const status = partData.state?.status ?? partData.status;
  const error = partData.error ?? partData.state?.error ?? partData.metadata?.error ?? partData.output;
  const pieces = [`tool=${partData.tool}`];
  if (partData.callID) {
    pieces.push(`call=${partData.callID}`);
  }
  if (status) {
    pieces.push(`status=${status}`);
  }
  if (filePath) {
    pieces.push(`file=${filePath}`);
  }
  if (error) {
    pieces.push(`error=${truncateSessionText(typeof error === "string" ? error : JSON.stringify(error))}`);
  }
  if (!filePath && !error) {
    pieces.push(`data=${truncateSessionText(JSON.stringify(partData))}`);
  }
  return pieces.join(" ");
}

function recordOpenCodeToolEvidence(partData, evidence, order) {
  const tool = String(partData.tool ?? "");
  const input = toolInput(partData);
  if (tool === "skill") {
    const name = input.name ?? input.skill ?? input.skillName ?? partData.name;
    addUnique(evidence.skills, name);
    if (isTddSkillName(name)) {
      evidence.timeline.firstTddSkill ??= { tool, name, order };
    }
    return;
  }

  if ((tool === "write" || tool === "edit") && typeof input.filePath === "string") {
    if (isVelaPlanFilePath(input.filePath)) {
      evidence.timeline.firstPlanWrite ??= { tool, filePath: input.filePath, order };
      return;
    }
    const entry = { tool, filePath: input.filePath, order };
    if (isTestFilePath(input.filePath)) {
      evidence.timeline.firstTestWrite ??= entry;
    } else {
      evidence.timeline.firstSourceWrite ??= entry;
    }
    return;
  }

  if (tool === "bash") {
    const command = input.command ?? input.cmd ?? partData.command;
    if (typeof command === "string" && isVerificationCommand(command)) {
      evidence.timeline.firstBashVerification ??= { tool, command, order };
    }
  }
}

function buildWorkflowFindings(timeline = {}) {
  const findings = [];
  if (timeline.firstPlanWrite && (!timeline.firstTddSkill || timeline.firstPlanWrite.order < timeline.firstTddSkill.order)) {
    findings.push("plan written before TDD skill");
  }
  if (timeline.firstSourceWrite && (!timeline.firstTestWrite || timeline.firstSourceWrite.order < timeline.firstTestWrite.order)) {
    findings.push("production source written before test file");
  }
  if (timeline.firstBashVerification?.command && isSyntaxOnlyVerificationCommand(timeline.firstBashVerification.command)) {
    findings.push("verification is syntax-only");
  }
  return findings;
}

function toolInput(partData) {
  return partData.input ?? partData.args ?? partData.state?.input ?? partData.state?.args ?? {};
}

function isTestFilePath(filePath) {
  return /(?:^|[/.\\_-])(test|spec)s?(?:[/.\\_-]|$)|(?:^|[/.\\])__tests__(?:[/.\\]|$)/i.test(filePath);
}

function isVelaPlanFilePath(filePath) {
  return /(?:^|[/.\\])\.vela[/.\\]tasks[/.\\][^/.\\]+[/.\\]plan\.md$/i.test(filePath);
}

function isTddSkillName(name) {
  return /(?:^|[/:])test-driven-development$/.test(String(name ?? ""));
}

function isVerificationCommand(command) {
  return (
    /\b(pnpm|npm|yarn|bun|vitest|pytest|ruff|mypy|pyright|tsc|vite|node)\b/.test(command) &&
    (/\b(test|build|check|typecheck|lint)\b/.test(command) || command.includes(" -c "))
  );
}

function isSyntaxOnlyVerificationCommand(command) {
  return /\bnode\s+-c\b/.test(command);
}

function formatTimelineEntry(entry) {
  if (entry.command) {
    return entry.command;
  }
  if (entry.name) {
    return [entry.tool, entry.name].filter(Boolean).join(" ");
  }
  return [entry.tool, entry.filePath ?? entry.command].filter(Boolean).join(" ");
}

export function isBlockingPlainTextPrompt(text) {
  return /(?:是否符合(?:你的)?预期|确认后|请确认|请选择|请问.*方案|你希望选择哪个方案|倾向于哪种方案|哪种方案|let me know if|does this look right|符合预期|确认这个方案)/i.test(String(text));
}

export function parseArgs(argv, env = process.env) {
  const taskIndex = argv.indexOf("--task");
  const traceIndex = argv.indexOf("--trace");
  const sessionIndex = argv.indexOf("--session");
  const latest = argv.includes("--latest");
  const watch = argv.includes("--watch");
  const json = argv.includes("--json");
  const help = argv.includes("--help") || argv.includes("-h");
  const intervalIndex = argv.indexOf("--interval");
  const positionalTrace = argv.find((value) => String(value).startsWith("vela_trace="));
  const trace = traceIndex >= 0 ? argv[traceIndex + 1] : positionalTrace ?? env.VELA_TRACE;
  const parsedTrace = parseTraceArg(trace);
  return {
    help,
    latest,
    watch,
    json,
    intervalMs: Math.max(500, Number.parseInt(argv[intervalIndex + 1] ?? "2000", 10) || 2000),
    trace,
    taskId: taskIndex >= 0 ? argv[taskIndex + 1] : parsedTrace.taskId,
    sessionId: sessionIndex >= 0 ? argv[sessionIndex + 1] : parsedTrace.sessionId
  };
}

function listLogFiles(logRoot) {
  if (!existsSync(logRoot)) {
    return [];
  }
  return readdirSync(logRoot, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".log"))
    .map((entry) => join(logRoot, entry.name))
    .sort();
}

function isQuestionRegistryLine(line) {
  return line.includes("service=tool.registry") && line.includes("question");
}

function isQuestionAskedEvidenceLine(line) {
  if (!line.includes("question")) {
    return false;
  }
  if (isQuestionRegistryLine(line)) {
    return false;
  }
  if (line.includes('"permission":"question"')) {
    return false;
  }
  return line.includes("tool=question") || line.includes("permission=question") || line.includes("question.asked") || line.includes("service=question");
}

function isRelevantTraceLine(line, taskId, sessionId) {
  return (
    Boolean(sessionId && line.includes(sessionId)) ||
    Boolean(taskId && line.includes(taskId)) ||
    line.includes("service=permission") ||
    isQuestionRegistryLine(line) ||
    isQuestionAskedEvidenceLine(line)
  );
}

function isTraceContextLine(line, { taskId, sessionId, activeSessionId }) {
  if (!taskId && !sessionId) {
    return true;
  }
  if (sessionId && line.includes(sessionId)) {
    return true;
  }
  if (taskId && line.includes(taskId)) {
    return true;
  }
  return Boolean(sessionId && activeSessionId === sessionId);
}

function updateActiveSessionId(activeSessionId, line) {
  const promptSession = extractField(line, "session.id");
  if (promptSession) {
    return promptSession;
  }
  if (line.includes("service=session ")) {
    return extractField(line, "id") ?? activeSessionId;
  }
  return activeSessionId;
}

function extractLineSessionId(line) {
  return extractField(line, "session.id") ?? (line.includes("service=session ") ? extractField(line, "id") : undefined);
}

function isVerificationPermissionLine(line) {
  if (!line.includes("service=permission") || !line.includes("permission=bash")) {
    return false;
  }
  return isVerificationCommand(line);
}

function createAgentStageDiagnostics() {
  return {
    sessionCreatedAgent: undefined,
    buildPlanCommandAgents: [],
    agentSwitchEvents: 0,
    llmAgentsAfterCommand: [],
    globalDeniedTools: [],
    globalDeniedToolsAfterCommand: [],
    planningContractInBuildRequest: false,
    providerRetryErrors: [],
    mixedState: [],
    seenBuildPlanCommand: false
  };
}

function updateAgentStageDiagnostics(diagnostics, line) {
  const sessionAgent = line.includes("service=session ") ? extractField(line, "agent") : undefined;
  if (!diagnostics.sessionCreatedAgent && sessionAgent) {
    diagnostics.sessionCreatedAgent = sessionAgent;
  }

  if (line.includes("command=build-plan")) {
    diagnostics.seenBuildPlanCommand = true;
    addUnique(diagnostics.buildPlanCommandAgents, extractField(line, "agent"));
  }

  if (line.includes("session.next.agent.switched")) {
    diagnostics.agentSwitchEvents += 1;
  }

  if (line.includes("service=llm")) {
    const agent = extractField(line, "agent");
    if (diagnostics.seenBuildPlanCommand) {
      addUnique(diagnostics.llmAgentsAfterCommand, agent);
    }
    if (agent === "vela-build" && includesPlanningContract(line)) {
      diagnostics.planningContractInBuildRequest = true;
    }
  }

  for (const tool of line.matchAll(/"permission":"([^"]+)","pattern":"\*","action":"deny"/g)) {
    addUnique(diagnostics.globalDeniedTools, tool[1]);
    if (diagnostics.seenBuildPlanCommand) {
      addUnique(diagnostics.globalDeniedToolsAfterCommand, tool[1]);
    }
  }

  if (line.includes("AI_APICallError") || line.includes("isRetryable")) {
    const retryable = line.includes('"isRetryable":true') || line.includes("isRetryable=true");
    const status = line.match(/"statusCode":(\d+)/)?.[1] ?? line.match(/statusCode=(\d+)/)?.[1];
    const marker = line.includes("litellm_cloud_proxy_error") ? "litellm_cloud_proxy_error" : "provider_error";
    addUnique(diagnostics.providerRetryErrors, [status, retryable ? "retryable" : "", marker].filter(Boolean).join(" "));
  }
}

function finalizeAgentStageDiagnostics(diagnostics) {
  const buildAgents = new Set(diagnostics.llmAgentsAfterCommand);
  if (buildAgents.has("vela-build") && diagnostics.planningContractInBuildRequest) {
    diagnostics.mixedState.push("build agent inherited planning contract");
  }
  if (buildAgents.has("vela-build") && diagnostics.globalDeniedToolsAfterCommand.some((tool) => tool === "edit" || tool === "write")) {
    diagnostics.mixedState.push("build agent still has plan-stage tool denies");
  }
  if (buildAgents.has("vela-build") && diagnostics.globalDeniedToolsAfterCommand.includes("bash")) {
    diagnostics.mixedState.push("build-stage bash command denied by allowlist");
  }
  diagnostics.globalDeniedTools.sort();
  diagnostics.globalDeniedToolsAfterCommand.sort();
}

function buildLocalTraceDiagnostics({ agentStageDiagnostics, planExists, planWriteDenials, planWritePermissions, verificationCommandDenials }) {
  const findings = [];
  const llmAgentsAfterCommand = agentStageDiagnostics.llmAgentsAfterCommand;
  if (agentStageDiagnostics.buildPlanCommandAgents.length > 0) {
    findings.push(`build-plan command agent: ${agentStageDiagnostics.buildPlanCommandAgents.join(", ")}`);
  }
  if (llmAgentsAfterCommand.includes("vela-build")) {
    findings.push("build-plan reached vela-build");
  }
  if (planWriteDenials.length > 0) {
    findings.push("plan write permission denied");
  }
  if (!planExists && planWritePermissions.length === 0 && !llmAgentsAfterCommand.includes("vela-build")) {
    findings.push("plan missing and no plan write attempt observed");
  }
  if (verificationCommandDenials.length > 0) {
    findings.push("verification command denied");
  }
  for (const issue of agentStageDiagnostics.mixedState) {
    findings.push(issue);
  }
  if (agentStageDiagnostics.providerRetryErrors.length > 0) {
    findings.push(`provider retry errors: ${agentStageDiagnostics.providerRetryErrors.length}`);
  }
  return {
    findings,
    stageSwitch: {
      buildPlanCommandSeen: agentStageDiagnostics.buildPlanCommandAgents.length > 0,
      buildPlanCommandAgents: agentStageDiagnostics.buildPlanCommandAgents,
      llmAgentsAfterCommand,
      reachedVelaBuild: llmAgentsAfterCommand.includes("vela-build")
    },
    permissions: {
      planWriteDenied: planWriteDenials.length,
      verificationCommandDenied: verificationCommandDenials.length
    }
  };
}

function hasAgentStageDiagnostics(diagnostics) {
  if (!diagnostics) return false;
  return Boolean(
    diagnostics.sessionCreatedAgent ||
      diagnostics.buildPlanCommandAgents.length > 0 ||
      diagnostics.agentSwitchEvents > 0 ||
      diagnostics.llmAgentsAfterCommand.length > 0 ||
      diagnostics.globalDeniedTools.length > 0 ||
      diagnostics.globalDeniedToolsAfterCommand.length > 0 ||
      diagnostics.planningContractInBuildRequest ||
      diagnostics.providerRetryErrors.length > 0
  );
}

function includesPlanningContract(line) {
  return line.includes("Vela planning contract") || line.includes("Stay in planning mode") || line.includes("Do not edit source");
}

function extractField(line, field) {
  return line.match(new RegExp(`${field}=([^\\s]+)`))?.[1];
}

function addUnique(list, value) {
  if (!value || list.includes(value)) return;
  list.push(value);
}

function pushEvidence(list, line) {
  if (list.length >= maxEvidenceItems) {
    return;
  }
  list.push(truncateEvidenceLine(line));
}

function truncateEvidenceLine(line) {
  const text = String(line);
  if (text.length <= maxEvidenceLineLength) {
    return text;
  }
  return `${text.slice(0, maxEvidenceLineLength)}... [truncated ${text.length - maxEvidenceLineLength} chars]`;
}

function firstMarkdownHeading(text) {
  return text.split(/\r?\n/).find((line) => line.startsWith("# "))?.replace(/^#\s+/, "").trim();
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
  console.log(`Usage: pnpm run track-task -- [--latest] [--task <id>] [--trace <task:session>] [--api <base-url>] [--json] [--watch] [--interval <ms>]

Examples:
  pnpm run track-task -- --latest
  pnpm run track-task -- --task 075ba644-21ee-487b-9a56-43e65ded55f5
  pnpm run track-task -- --trace vela_trace=075ba644-21ee-487b-9a56-43e65ded55f5:ses_17example
  pnpm run track-task -- vela_trace=075ba644-21ee-487b-9a56-43e65ded55f5:ses_17example
  VELA_TRACE=075ba644-21ee-487b-9a56-43e65ded55f5:ses_17example pnpm run track-task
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
    const inspection = args.trace || args.sessionId
      ? await loadTraceInspection({ apiBaseUrl, taskId: args.taskId, sessionId: args.sessionId })
      : await loadTaskInspection({ apiBaseUrl, taskId: args.taskId });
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
