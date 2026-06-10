#!/usr/bin/env node
import { createRequire } from "node:module";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import {
  DEFAULT_VELA_OPENCODE_PROFILE_ROOT,
  DEFAULT_VELA_TASK_WORKTREE_ROOT
} from "../../../scripts/vela-paths.mjs";

const defaultHost = "127.0.0.1";
const defaultPort = "8787";
const defaultProjectRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const maxEvidenceItems = 24;
const maxEvidenceLineLength = 260;
const maxSessionTextLength = 600;
const require = createRequire(import.meta.url);

function argValue(argv, name) {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
}

function cleanUrl(value) {
  return String(value ?? "").trim().replace(/\/+$/, "");
}

function unquoteEnvValue(value) {
  const trimmed = String(value ?? "").trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function loadTrackTaskEnv(root = defaultProjectRoot, env = process.env) {
  const envPath = resolve(root, ".env");
  if (!existsSync(envPath)) {
    return { ...env };
  }
  const parsed = {};
  for (const rawLine of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const equals = line.indexOf("=");
    if (equals <= 0) {
      continue;
    }
    const key = line.slice(0, equals).trim();
    if (!key || Object.prototype.hasOwnProperty.call(env, key)) {
      continue;
    }
    parsed[key] = unquoteEnvValue(line.slice(equals + 1));
  }
  return { ...parsed, ...env };
}

function cloudApiCandidate(argv = [], env = process.env) {
  const cliValue = argValue(argv, "--api");
  if (cliValue?.trim()) {
    return { value: cliValue, source: "cli" };
  }
  if (env.VELA_TASK_TRACE_API_BASE_URL?.trim()) {
    return { value: env.VELA_TASK_TRACE_API_BASE_URL, source: "trace_worker" };
  }
  if (env.VELA_CLOUD_API_BASE_URL?.trim()) {
    return { value: env.VELA_CLOUD_API_BASE_URL, source: "direct" };
  }
  if (env.VELA_API_PUBLIC_URL?.trim()) {
    return { value: env.VELA_API_PUBLIC_URL, source: "direct" };
  }
  if (env.VELA_API_BASE_URL?.trim()) {
    return { value: env.VELA_API_BASE_URL, source: "direct" };
  }
  return { value: undefined, source: "missing" };
}

function cloudflareAccessHeaders(env = process.env) {
  const clientId = env.CF_ACCESS_CLIENT_ID?.trim() || env.CLOUDFLARE_ACCESS_CLIENT_ID?.trim();
  const clientSecret = env.CF_ACCESS_CLIENT_SECRET?.trim() || env.CLOUDFLARE_ACCESS_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return {};
  }
  return {
    "CF-Access-Client-Id": clientId,
    "CF-Access-Client-Secret": clientSecret
  };
}

export function resolveApiTarget(argv = [], env = process.env) {
  const cloud = argv.includes("--cloud");
  if (!cloud) {
    return { apiBaseUrl: resolveApiBaseUrl(argv, env), requestHeaders: {}, cloud: false, source: "local" };
  }

  const candidate = cloudApiCandidate(argv, env);
  if (!candidate.value) {
    throw new Error("Cloud task tracking requires --api, VELA_TASK_TRACE_API_BASE_URL, VELA_CLOUD_API_BASE_URL, VELA_API_PUBLIC_URL, or VELA_API_BASE_URL");
  }

  const requestHeaders = candidate.source === "trace_worker" ? {} : cloudflareAccessHeaders(env);
  if (candidate.source === "direct" && Object.keys(requestHeaders).length === 0) {
    throw new Error("Direct cloud task tracking requires Cloudflare Access service token env or a token-wrapping worker URL");
  }

  return {
    apiBaseUrl: cleanUrl(candidate.value),
    requestHeaders,
    cloud: true,
    source: candidate.source
  };
}

export function resolveApiBaseUrl(argv = [], env = process.env) {
  if (argv.includes("--cloud")) {
    return resolveApiTarget(argv, env).apiBaseUrl;
  }
  const cliValue = argValue(argv, "--api");
  const raw = cliValue?.trim() || env.VELA_API_BASE_URL?.trim() || `http://${env.VELA_API_HOST?.trim() || defaultHost}:${env.VELA_API_PORT?.trim() || defaultPort}`;
  return cleanUrl(raw);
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
  const apiTaskUnavailable = errors.some((error) => error.name === "api");
  const snapshotFindings = buildSnapshotDiagnosticFindings({ task, runtime, events });
  const remoteOpenCodeSession = input.remoteOpenCodeSession;
  const remoteOpenCodeErrors = remoteOpenCodeSession?.errors ?? [];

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
  if (apiTaskUnavailable) {
    lines.push(localTrace ? "- API task unavailable; local trace evidence follows and may still prove task progress." : "- API task unavailable; no local trace fallback was requested for this target.");
  } else if (!runtime) {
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

  if (remoteOpenCodeErrors.length > 0) {
    lines.push("", "opencode runtime errors:");
    for (const error of remoteOpenCodeErrors.slice(0, 6)) {
      lines.push(`- ${formatRemoteOpenCodeError(error)}`);
    }
  }
  if (remoteOpenCodeSession?.toolCounts || remoteOpenCodeSession?.explorationGate) {
    lines.push("", "remote opencode session evidence:");
    lines.push(`message count: ${remoteOpenCodeSession.messageCount ?? 0}`);
    lines.push(`tool counts: ${compactJson(remoteOpenCodeSession.toolCounts ?? {})}`);
    if (remoteOpenCodeSession.assistantClaimedSubagents) {
      lines.push(`assistant claimed subagents: ${remoteOpenCodeSession.assistantClaimedSubagents}`);
    }
    if (remoteOpenCodeSession.subagentResults?.length > 0) {
      lines.push("subagent results:");
      for (const result of remoteOpenCodeSession.subagentResults) {
        const flags = [];
        if (result.emptyResult) flags.push("empty_result");
        lines.push(
          `- ${result.subagentType ?? "(unknown)"} ${result.sessionId ?? "(no-session)"} status=${result.status ?? "(unknown)"} resultChars=${result.resultChars}${flags.length ? ` ${flags.join(" ")}` : ""} description=${result.description ?? ""}`.trim()
        );
      }
    }
    if (remoteOpenCodeSession.explorationGate) {
      const gate = remoteOpenCodeSession.explorationGate;
      lines.push("Gate 1 exploration:");
      lines.push(`asked: ${gate.asked ? "yes" : "no"}`);
      lines.push(`selected parallel: ${gate.selectedParallel ? "yes" : "no"}`);
      lines.push(`task calls before next question: ${gate.taskCallsAfterAnswer}`);
      lines.push(`vela-explorer task calls before next question: ${gate.explorerTaskCallsAfterAnswer}`);
      lines.push(`empty vela-explorer results before next question: ${gate.emptyExplorerTaskResultsAfterAnswer}`);
      lines.push(`vela-reviewer task calls before next question: ${gate.reviewerTaskCallsAfterAnswer}`);
      lines.push(`empty vela-reviewer results before next question: ${gate.emptyReviewerTaskResultsAfterAnswer}`);
      lines.push(`first tool after answer: ${gate.firstToolAfterAnswer ?? "(none)"}`);
    }
  }
  if (remoteOpenCodeSession?.error) {
    lines.push("", `opencode runtime evidence error: ${remoteOpenCodeSession.error}`);
  }

  if (snapshotFindings.length > 0) {
    lines.push("", "diagnostic findings:");
    for (const finding of snapshotFindings) {
      lines.push(`- ${finding}`);
    }
  }

  if (localTrace) {
    lines.push("", "local trace:");
    lines.push(`task: ${localTrace.taskId ?? "(unknown)"}`);
    lines.push(`session: ${localTrace.sessionId ?? "(unknown)"}`);
    if (localTrace.localTaskDb?.task) {
      const taskDb = localTrace.localTaskDb;
      lines.push("local task db:");
      lines.push(`path: ${taskDb.dbPath}`);
      lines.push(`title: ${taskDb.task.title ?? "(untitled)"}`);
      lines.push(`stage: ${taskDb.task.stage ?? "(unknown)"}`);
      lines.push(`updated: ${taskDb.task.updatedAt ?? "(unknown)"}`);
      for (const event of taskDb.events.slice(-6)) {
        lines.push(`- ${[event.createdAt, event.stage, event.type, event.url].filter(Boolean).join(" ")}`.trim());
      }
    }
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
    if (hasAgentStageDiagnostics(localTrace.agentStageDiagnostics)) {
      const diagnostics = localTrace.agentStageDiagnostics;
      lines.push("agent stage diagnostics:");
      if (diagnostics.sessionCreatedAgent) {
        lines.push(`session created agent: ${diagnostics.sessionCreatedAgent}`);
      }
      lines.push(`agent switch events: ${diagnostics.agentSwitchEvents}`);
      if (diagnostics.llmAgents.length > 0) {
        lines.push(`LLM agents: ${diagnostics.llmAgents.join(", ")}`);
      }
      if (diagnostics.globalDeniedTools.length > 0) {
        lines.push(`session global denied tools: ${diagnostics.globalDeniedTools.join(", ")}`);
      }
      lines.push(`planning contract leaked into non-planner request: ${diagnostics.planningContractInNonPlannerRequest ? "yes" : "no"}`);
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
        if (timeline.firstSourceWrite) {
          lines.push(`first source write: ${formatTimelineEntry(timeline.firstSourceWrite)}`);
        }
        if (timeline.firstTestWrite) {
          lines.push(`first test write: ${formatTimelineEntry(timeline.firstTestWrite)}`);
        }
        if (timeline.firstBashVerification) {
          lines.push(`first bash verification: ${formatTimelineEntry(timeline.firstBashVerification)}`);
        }
        if (timeline.tddOrder) {
          lines.push(`TDD order: ${formatTddOrder(timeline.tddOrder)}`);
        }
      }
      if (localTrace.openCodeSession.toolDetails?.length > 0) {
        lines.push("tool details:");
        for (const detail of localTrace.openCodeSession.toolDetails) {
          lines.push(`- ${detail}`);
        }
      }
      if (localTrace.openCodeSession.toolErrors?.length > 0) {
        lines.push("tool errors:");
        for (const error of localTrace.openCodeSession.toolErrors) {
          lines.push(`- ${error}`);
        }
      }
      if (localTrace.openCodeSession.subagentResults?.length > 0) {
        lines.push("subagent results:");
        for (const result of localTrace.openCodeSession.subagentResults) {
          const flags = [];
          if (result.emptyResult) flags.push("empty_result");
          if (result.childToolErrors > 0) flags.push(`child_tool_errors=${result.childToolErrors}`);
          lines.push(
            `- ${result.subagentType ?? "(unknown)"} ${result.sessionId ?? "(no-session)"} status=${result.status ?? "(unknown)"} resultChars=${result.resultChars}${flags.length ? ` ${flags.join(" ")}` : ""} description=${result.description ?? ""}`.trim()
          );
        }
      }
      if (localTrace.openCodeSession.explorationGate) {
        const gate = localTrace.openCodeSession.explorationGate;
        lines.push("Gate 1 exploration:");
        lines.push(`asked: ${gate.asked ? "yes" : "no"}`);
        lines.push(`selected parallel: ${gate.selectedParallel ? "yes" : "no"}`);
        lines.push(`task calls before next question: ${gate.taskCallsAfterAnswer}`);
        lines.push(`vela-explorer task calls before next question: ${gate.explorerTaskCallsAfterAnswer}`);
        lines.push(`empty vela-explorer results before next question: ${gate.emptyExplorerTaskResultsAfterAnswer}`);
        lines.push(`vela-reviewer task calls before next question: ${gate.reviewerTaskCallsAfterAnswer}`);
        lines.push(`empty vela-reviewer results before next question: ${gate.emptyReviewerTaskResultsAfterAnswer}`);
        lines.push(`first tool after answer: ${gate.firstToolAfterAnswer ?? "(none)"}`);
        lines.push(`assistant reported task unavailable: ${gate.assistantReportedTaskUnavailable ? "yes" : "no"}`);
      }
      if (localTrace.openCodeSession.tddGate) {
        const gate = localTrace.openCodeSession.tddGate;
        lines.push("TDD gate:");
        lines.push(`executing-plans loaded: ${gate.executingPlansLoaded ? "yes" : "no"}`);
        lines.push(`test-driven-development loaded: ${gate.tddLoaded ? "yes" : "no"}`);
        lines.push(`first code/test/config edit before TDD: ${gate.firstTddGuardedEditBeforeTdd ?? "(none)"}`);
      }
      if (localTrace.openCodeSession.blockingPlainText) {
        lines.push("blocking plain-text prompt: yes");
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

function buildSnapshotDiagnosticFindings({ task, runtime, events }) {
  const findings = [];
  if (hasPreparedShellPromptWithoutRuntimeActivity({ task, runtime, events })) {
    findings.push("shell prompt prepared but no OpenCode runtime activity observed");
  }
  return findings;
}

function hasPreparedShellPromptWithoutRuntimeActivity({ task, runtime, events }) {
  if (!runtime || task?.stage !== "planning") {
    return false;
  }
  const preparedIndex = events.findIndex(
    (event) =>
      event?.type === "stage_transitioned" &&
      event?.stage === "planning" &&
      event?.payload?.reason === "opencode_planning_started" &&
      event?.payload?.shellPromptPrepared === true
  );
  if (preparedIndex < 0) {
    return false;
  }
  return !events.slice(preparedIndex + 1).some(isOpenCodeRuntimeProgressEvent);
}

function isOpenCodeRuntimeProgressEvent(event) {
  if (!event) {
    return false;
  }
  if (["runtime_event", "permission_requested", "question_requested", "artifact_written", "plan_ready", "verification_completed"].includes(event.type)) {
    return true;
  }
  return event.payload?.subtype === "question_requested" || event.payload?.runtime === true;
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
  const resolvedLogRoot = resolve(root, logRoot ?? DEFAULT_VELA_OPENCODE_PROFILE_ROOT, "xdg/data/opencode/log");
  const resolvedWorktreeRoot = resolve(root, worktreeRoot ?? DEFAULT_VELA_TASK_WORKTREE_ROOT);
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
  const openCodeSession = collectOpenCodeSessionEvidence({ sessionId: resolvedSessionId, projectRoot: root });
  const localTaskDb = collectLocalTaskDbEvidence({ taskId, projectRoot: root });
  const diagnostics = buildLocalTraceDiagnostics({
    agentStageDiagnostics,
    planExists: Boolean(planText),
    planWriteDenials,
    planWritePermissions,
    verificationCommandDenials,
    openCodeSession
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
    questionAskedEvidence,
    questionRegistryLines,
    permissionDenials,
    planWritePermissions,
    planWriteDenials,
    verificationCommandPermissions,
    verificationCommandDenials,
    relevantEvents,
    localTaskDb,
    openCodeSession,
    agentStageDiagnostics,
    diagnostics
  };
}

export function collectOpenCodeSessionEvidence({ sessionId, projectRoot = defaultProjectRoot, dbPath } = {}) {
  if (!sessionId) {
    return undefined;
  }
  const resolvedDbPath = resolve(projectRoot, dbPath ?? DEFAULT_VELA_OPENCODE_PROFILE_ROOT, "xdg/data/opencode/opencode.db");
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
    const toolErrors = [];
    const subagentResults = [];
    const skills = [];
    const timeline = {};
    const explorationGate = createExplorationGateEvidence();
    const tddGate = createTddGateEvidence();
    let finalAssistantText = "";
    let assistantTextStop = false;

    for (const message of messages) {
      const messageData = parseJsonValue(message.data);
      if (messageData?.role !== "assistant") {
        continue;
      }
      const parts = db.prepare("SELECT id, time_created, data FROM part WHERE session_id = ? AND message_id = ? ORDER BY time_created ASC, id ASC").all(sessionId, message.id);
      for (const part of parts) {
        const partData = parseJsonValue(part.data);
        if (partData?.type === "tool") {
          toolCounts[partData.tool] = (toolCounts[partData.tool] ?? 0) + 1;
          recordExplorationGateTool(partData, explorationGate);
          recordTddGateTool(partData, tddGate);
          recordOpenCodeToolEvidence(partData, { skills, timeline });
          if (partData.tool === "task") {
            subagentResults.push(summarizeSubagentResult(partData, db));
          }
          if (partData.state?.status === "error" && toolErrors.length < 12) {
            toolErrors.push(summarizeToolPart(partData));
          }
          if (["invalid", "write", "edit", "question", "task"].includes(String(partData.tool)) && toolDetails.length < 12) {
            toolDetails.push(summarizeToolPart(partData));
          }
        }
        if (partData?.type === "reasoning" && typeof partData.text === "string") {
          recordExplorationGateReasoning(partData.text, explorationGate);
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
      toolErrors,
      subagentResults,
      skills,
      timeline,
      explorationGate: explorationGate.asked ? explorationGate : undefined,
      tddGate: tddGate.executingPlansLoaded || tddGate.tddLoaded || tddGate.firstTddGuardedEditBeforeTdd ? tddGate : undefined,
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

function collectLocalTaskDbEvidence({ taskId, projectRoot = defaultProjectRoot } = {}) {
  if (!taskId) {
    return undefined;
  }
  const runtimeRoot = resolve(projectRoot, ".vela/runtime");
  if (!existsSync(runtimeRoot)) {
    return undefined;
  }
  const dbPaths = readdirSync(runtimeRoot, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".db"))
    .map((entry) => join(runtimeRoot, entry.name))
    .sort((left, right) => right.localeCompare(left));
  if (dbPaths.length === 0) {
    return undefined;
  }

  let Database;
  try {
    Database = require(require.resolve("better-sqlite3", { paths: [join(projectRoot, "packages/storage"), projectRoot] }));
  } catch (error) {
    return { error: `better-sqlite3 unavailable: ${error instanceof Error ? error.message : String(error)}` };
  }

  for (const dbPath of dbPaths) {
    let db;
    try {
      db = new Database(dbPath, { readonly: true });
      const row = db.prepare("SELECT id, title, stage, created_at, updated_at FROM tasks WHERE id = ?").get(taskId);
      if (!row) {
        continue;
      }
      const events = db
        .prepare("SELECT type, stage, payload_json, created_at FROM task_events WHERE task_id = ? ORDER BY created_at ASC, id ASC")
        .all(taskId)
        .map((event) => {
          const payload = parseJsonValue(event.payload_json) ?? {};
          return {
            type: event.type,
            stage: event.stage,
            createdAt: event.created_at,
            url: typeof payload.url === "string" ? payload.url : undefined
          };
        });
      return {
        dbPath,
        task: {
          id: row.id,
          title: row.title,
          stage: row.stage,
          createdAt: row.created_at,
          updatedAt: row.updated_at
        },
        events
      };
    } catch {
      // Try the next runtime database. Old dev DBs may be partially migrated.
    } finally {
      db?.close();
    }
  }

  return undefined;
}

function createExplorationGateEvidence() {
  return {
    asked: false,
    selectedParallel: false,
    answered: false,
    taskCallsAfterAnswer: 0,
    explorerTaskCallsAfterAnswer: 0,
    emptyExplorerTaskResultsAfterAnswer: 0,
    reviewerTaskCallsAfterAnswer: 0,
    emptyReviewerTaskResultsAfterAnswer: 0,
    otherTaskCallsAfterAnswer: 0,
    firstToolAfterAnswer: undefined,
    assistantReportedTaskUnavailable: false,
    explorationWindowClosedByQuestion: false
  };
}

function createTddGateEvidence() {
  return {
    executingPlansLoaded: false,
    tddLoaded: false,
    firstTddGuardedEditBeforeTdd: undefined
  };
}

function recordTddGateTool(partData, gate) {
  const tool = String(partData.tool ?? "");
  const input = toolInput(partData);
  if (tool === "skill") {
    const name = String(input.name ?? input.skill ?? input.skillName ?? "");
    if (/(^|\/)executing-plans$/.test(name)) gate.executingPlansLoaded = true;
    if (/(^|\/)test-driven-development$/.test(name)) gate.tddLoaded = true;
    return;
  }
  if ((tool === "edit" || tool === "write") && gate.executingPlansLoaded && !gate.tddLoaded && typeof input.filePath === "string" && isTddGuardedEditFile(input.filePath)) {
    gate.firstTddGuardedEditBeforeTdd ??= input.filePath;
  }
}

function recordExplorationGateTool(partData, gate) {
  const tool = String(partData.tool ?? "");
  if (tool === "question" && isExplorationGateQuestion(partData)) {
    gate.asked = true;
    const text = JSON.stringify(partData.state?.output ?? partData.output ?? "");
    if (text.includes("启用只读并行探索")) {
      gate.selectedParallel = true;
      gate.answered = true;
    }
    return;
  }

  if (!gate.answered) {
    return;
  }
  if (!gate.firstToolAfterAnswer) {
    gate.firstToolAfterAnswer = tool;
  }
  if (tool === "question") {
    gate.explorationWindowClosedByQuestion = true;
    return;
  }
  if (gate.explorationWindowClosedByQuestion) {
    return;
  }
  if (tool === "task") {
    gate.taskCallsAfterAnswer += 1;
    const subagentType = toolInput(partData).subagent_type;
    if (subagentType === "vela-explorer") {
      gate.explorerTaskCallsAfterAnswer += 1;
      if (isEmptyTaskResult(partData)) {
        gate.emptyExplorerTaskResultsAfterAnswer += 1;
      }
    } else if (subagentType === "vela-reviewer") {
      gate.reviewerTaskCallsAfterAnswer += 1;
      if (isEmptyTaskResult(partData)) {
        gate.emptyReviewerTaskResultsAfterAnswer += 1;
      }
    } else {
      gate.otherTaskCallsAfterAnswer += 1;
    }
  }
}

function recordExplorationGateReasoning(text, gate) {
  if (!gate.answered) {
    return;
  }
  if (/no [`'"]?task[`'"]? tool|there'?s no [`'"]?task[`'"]? tool|available tools are/i.test(text)) {
    if (/no [`'"]?task[`'"]? tool|there'?s no [`'"]?task[`'"]? tool|没有\s*task\s*工具/.test(text)) {
      gate.assistantReportedTaskUnavailable = true;
    }
  }
}

function isExplorationGateQuestion(partData) {
  const input = toolInput(partData);
  const questions = Array.isArray(input.questions) ? input.questions : [];
  return questions.some((question) => {
    const header = String(question?.header ?? "");
    const text = String(question?.question ?? "");
    const labels = Array.isArray(question?.options) ? question.options.map((option) => String(option?.label ?? "")).join(" ") : "";
    return header.includes("探索策略") || text.includes("只读并行探索") || labels.includes("启用只读并行探索");
  });
}

function selectPlanPath(root, resolvedWorktreeRoot, taskId) {
  const candidates = [
    join(resolvedWorktreeRoot, taskId, ".vela", "plan.md"),
    join(resolvedWorktreeRoot, taskId, "worktree", ".vela", "plan.md"),
    join(root, ".vela-worktrees", taskId, ".vela", "plan.md"),
    join(root, ".vela", "tasks", taskId, "worktree", ".vela", "plan.md"),
    join(resolvedWorktreeRoot, taskId, "worktree", ".vela/tasks", taskId, "plan.md"),
    join(resolvedWorktreeRoot, taskId, ".vela/tasks", taskId, "plan.md"),
    join(root, ".vela", "tasks", taskId, "worktree", ".vela/tasks", taskId, "plan.md")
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

export async function loadTaskInspection({ apiBaseUrl, taskId, fetchImpl = fetch, requestHeaders = {} }) {
  const task = taskId ? { id: taskId } : await loadLatestTask(apiBaseUrl, fetchImpl, requestHeaders);
  if (!task) {
    throw new Error(taskId ? `Task not found: ${taskId}` : "No active tasks found");
  }

  const encodedTaskId = encodeURIComponent(task.id);
  const snapshot = await fetchJson(fetchImpl, `${apiBaseUrl}/api/tasks/${encodedTaskId}/snapshot`, requestHeaders);
  const resolvedTask = snapshot.task ?? task;
  const [events, logs, permissions, diff] = await Promise.all([
    fetchOptionalJson(fetchImpl, `${apiBaseUrl}/api/tasks/${encodedTaskId}/events`, "events", { events: [] }, requestHeaders),
    fetchOptionalJson(fetchImpl, `${apiBaseUrl}/api/tasks/${encodedTaskId}/logs`, "logs", { text: "", events: [] }, requestHeaders),
    fetchOptionalJson(fetchImpl, `${apiBaseUrl}/api/tasks/${encodedTaskId}/permissions`, "permissions", { permissions: [] }, requestHeaders),
    fetchOptionalJson(fetchImpl, `${apiBaseUrl}/api/tasks/${encodedTaskId}/diff`, "diff", snapshot.diff ?? { files: [], unifiedDiff: "" }, requestHeaders)
  ]);
  const remoteOpenCodeSession = await fetchRemoteOpenCodeSessionEvidence({ snapshot, fetchImpl, requestHeaders });
  const errors = [events, logs, permissions, diff, remoteOpenCodeSession].flatMap((result) => result?.error ? [result.error] : []).filter((error) => !shouldSuppressOptionalEndpointError(error, snapshot));

  return {
    task: resolvedTask,
    snapshot,
    events: events.value,
    logs: logs.value,
    permissions: permissions.value,
    diff: diff.value,
    remoteOpenCodeSession: remoteOpenCodeSession?.value,
    errors
  };
}

export async function loadTraceInspection({ apiBaseUrl, taskId, sessionId, fetchImpl = fetch, projectRoot = defaultProjectRoot, requestHeaders = {}, localEvidence = true }) {
  try {
    const inspection = await loadTaskInspection({ apiBaseUrl, taskId, fetchImpl, requestHeaders });
    if (localEvidence) {
      inspection.localTrace = collectLocalTraceEvidence({ taskId: inspection.task?.id ?? taskId, sessionId, projectRoot });
    }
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
      ...(localEvidence ? { localTrace: collectLocalTraceEvidence({ taskId, sessionId, projectRoot }) } : {})
    };
  }
}

async function loadLatestTask(apiBaseUrl, fetchImpl, requestHeaders = {}) {
  const body = await fetchJson(fetchImpl, `${apiBaseUrl}/api/tasks?view=active`, requestHeaders);
  return selectTask(body.tasks);
}

async function fetchJson(fetchImpl, url, requestHeaders = {}) {
  let response;
  try {
    response = await fetchImpl(url, Object.keys(requestHeaders).length > 0 ? { headers: requestHeaders } : undefined);
  } catch (error) {
    throw new Error(`${url} request failed before response: ${formatFetchError(error)}`);
  }
  const text = await response.text();
  const body = text ? parseJson(text, url) : {};
  if (!response.ok) {
    const message = body?.error ? `${body.error}` : response.statusText;
    throw new Error(`${url} failed ${response.status}: ${message}`);
  }
  return body;
}

function formatFetchError(error) {
  const message = error instanceof Error ? error.message : String(error);
  const cause = error?.cause && typeof error.cause === "object" ? error.cause : undefined;
  const code = typeof cause?.code === "string" ? cause.code : undefined;
  const causeMessage = typeof cause?.message === "string" ? cause.message : undefined;
  return [message, code, causeMessage].filter(Boolean).join(" / ");
}

async function fetchOptionalJson(fetchImpl, url, name, fallback, requestHeaders = {}) {
  try {
    return { value: await fetchJson(fetchImpl, url, requestHeaders) };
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

async function fetchRemoteOpenCodeSessionEvidence({ snapshot, fetchImpl, requestHeaders = {} }) {
  const target = parseOpenCodeShellTarget(snapshot?.shellTarget);
  if (!target) {
    return { value: undefined };
  }
  const url = new URL(`${target.serverUrl.replace(/\/+$/, "")}/session/${encodeURIComponent(target.sessionId)}/message`);
  url.searchParams.set("directory", target.directory);
  try {
    const messages = await fetchJson(fetchImpl, url.toString(), requestHeaders);
    return { value: summarizeRemoteOpenCodeMessages(messages) };
  } catch (error) {
    return {
      value: { messageCount: 0, errors: [] },
      error: {
        name: "opencode_session",
        message: error instanceof Error ? error.message : String(error)
      }
    };
  }
}

export function summarizeRemoteOpenCodeMessages(messages) {
  if (!Array.isArray(messages)) {
    return { messageCount: 0, errors: extractRemoteOpenCodeErrors(messages) };
  }
  const toolCounts = {};
  const toolDetails = [];
  const toolErrors = [];
  const subagentResults = [];
  const explorationGate = createExplorationGateEvidence();
  let assistantClaimedSubagents;

  for (const message of messages) {
    const role = message?.info?.role ?? message?.role;
    if (role !== "assistant") continue;
    const parts = Array.isArray(message.parts) ? message.parts : [];
    for (const part of parts) {
      if (part?.type === "tool") {
        toolCounts[part.tool] = (toolCounts[part.tool] ?? 0) + 1;
        recordExplorationGateTool(part, explorationGate);
        if (part.tool === "task") {
          subagentResults.push(summarizeRemoteSubagentResult(part));
        }
        if ((part.state?.status ?? part.status) === "error" && toolErrors.length < 12) {
          toolErrors.push(summarizeToolPart(part));
        }
        if (["invalid", "write", "edit", "question", "task"].includes(String(part.tool)) && toolDetails.length < 12) {
          toolDetails.push(summarizeToolPart(part));
        }
      }
      const text = typeof part?.text === "string" ? part.text : typeof part?.content === "string" ? part.content : "";
      if (text) {
        assistantClaimedSubagents ??= claimedSubagentCountFromText(text);
      }
      if (part?.type === "reasoning" && text) {
        recordExplorationGateReasoning(text, explorationGate);
      }
    }
  }

  return {
    messageCount: messages.length,
    errors: extractRemoteOpenCodeErrors(messages),
    toolCounts,
    toolDetails,
    toolErrors,
    subagentResults,
    assistantClaimedSubagents,
    explorationGate: explorationGate.asked || explorationGate.answered || explorationGate.taskCallsAfterAnswer > 0 ? explorationGate : undefined
  };
}

function summarizeRemoteSubagentResult(partData) {
  const input = toolInput(partData);
  const output = String(partData.state?.output ?? partData.output ?? "");
  const resultText = extractTaskResult(output);
  const sessionId = String(partData.state?.metadata?.sessionId ?? partData.metadata?.sessionId ?? extractTaskSessionId(output) ?? "");
  return {
    sessionId: sessionId || undefined,
    subagentType: input.subagent_type,
    description: input.description,
    status: partData.state?.status ?? partData.status,
    resultChars: resultText.length,
    emptyResult: resultText.length === 0
  };
}

function claimedSubagentCountFromText(text) {
  const normalized = String(text).replace(/\s+/g, " ");
  const digit = normalized.match(/(?:启动|起|开|调用|使用|spawn(?:ed)?|launch(?:ed)?)\s*(\d+)\s*(?:个|名|路)?\s*(?:只读)?(?:子代理|sub-?agents?|agents?)/i);
  if (digit) return Number(digit[1]);
  const chinese = normalized.match(/(?:启动|起|开|调用|使用)\s*([一二两三四])\s*(?:个|名|路)?\s*(?:只读)?子代理/);
  if (!chinese) return undefined;
  return { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4 }[chinese[1]];
}

function parseOpenCodeShellTarget(shellTarget) {
  if (!shellTarget?.sessionBound || typeof shellTarget.href !== "string") {
    return undefined;
  }
  let url;
  try {
    url = new URL(shellTarget.href);
  } catch {
    return undefined;
  }
  const serverUrl = url.searchParams.get("server_url")?.trim();
  if (!serverUrl) {
    return undefined;
  }
  const segments = url.pathname.split("/").filter(Boolean);
  const sessionIndex = segments.indexOf("session");
  if (sessionIndex <= 0 || sessionIndex + 1 >= segments.length) {
    return undefined;
  }
  const directory = decodeBase64UrlSegment(segments[sessionIndex - 1]);
  const sessionId = segments[sessionIndex + 1];
  if (!directory || !sessionId) {
    return undefined;
  }
  return { serverUrl: cleanUrl(serverUrl), directory, sessionId };
}

function decodeBase64UrlSegment(value) {
  try {
    return Buffer.from(value, "base64url").toString("utf8");
  } catch {
    return undefined;
  }
}

function extractRemoteOpenCodeErrors(messages) {
  if (!Array.isArray(messages)) {
    return [];
  }
  const errors = [];
  for (const message of messages) {
    const info = message?.info ?? {};
    if (info.role !== "assistant" || !info.error) {
      continue;
    }
    const data = info.error.data ?? {};
    errors.push({
      name: info.error.name ?? "Error",
      message: data.message ?? info.error.message ?? "unknown OpenCode assistant error",
      statusCode: data.statusCode,
      providerID: info.providerID,
      modelID: info.modelID,
      endpoint: data.metadata?.url
    });
  }
  return errors;
}

function formatRemoteOpenCodeError(error) {
  const model = [error.providerID, error.modelID].filter(Boolean).join("/");
  return [
    error.name ?? "Error",
    error.statusCode ? `status=${error.statusCode}` : undefined,
    model || undefined,
    truncateEvidenceLine(error.message ?? ""),
    error.endpoint ? `endpoint=${error.endpoint}` : undefined
  ].filter(Boolean).join(" ");
}

function shouldSuppressOptionalEndpointError(error, snapshot) {
  if (error.name === "logs" && error.message.includes("failed 404") && hasSnapshotLogs(snapshot?.logs)) {
    return true;
  }
  return false;
}

function hasSnapshotLogs(logs) {
  if (!logs) {
    return false;
  }
  if (Array.isArray(logs.lines) && logs.lines.length > 0) {
    return true;
  }
  if (typeof logs.text === "string" && logs.text.trim()) {
    return true;
  }
  return Array.isArray(logs.events) && logs.events.length > 0;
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
  if (input.subagent_type) {
    pieces.push(`subagent_type=${input.subagent_type}`);
  }
  if (input.description) {
    pieces.push(`description=${truncateSessionText(input.description)}`);
  }
  if (filePath) {
    pieces.push(`file=${filePath}`);
  }
  if (error) {
    pieces.push(`error=${truncateSessionText(typeof error === "string" ? error : JSON.stringify(error))}`);
  }
  if (!filePath && !error && !input.subagent_type && !input.description) {
    pieces.push(`data=${truncateSessionText(JSON.stringify(partData))}`);
  }
  return pieces.join(" ");
}

function summarizeSubagentResult(partData, db) {
  const input = toolInput(partData);
  const output = String(partData.state?.output ?? partData.output ?? "");
  const resultText = extractTaskResult(output);
  const sessionId = String(partData.state?.metadata?.sessionId ?? partData.metadata?.sessionId ?? extractTaskSessionId(output) ?? "");
  const childToolErrors = sessionId ? countChildToolErrors(db, sessionId) : 0;
  return {
    sessionId: sessionId || undefined,
    subagentType: input.subagent_type,
    description: input.description,
    status: partData.state?.status ?? partData.status,
    resultChars: resultText.length,
    emptyResult: resultText.length === 0,
    childToolErrors
  };
}

function extractTaskResult(output) {
  const match = String(output ?? "").match(/<task_result>\s*([\s\S]*?)\s*<\/task_result>/);
  return (match?.[1] ?? "").trim();
}

function extractTaskSessionId(output) {
  return String(output ?? "").match(/<task id="([^"]+)"/)?.[1];
}

function isEmptyTaskResult(partData) {
  if ((partData.state?.status ?? partData.status) !== "completed") {
    return false;
  }
  const output = partData.state?.output ?? partData.output;
  if (typeof output !== "string") {
    return false;
  }
  return extractTaskResult(output).length === 0;
}

function countChildToolErrors(db, sessionId) {
  try {
    return db.prepare("SELECT count(*) AS count FROM part WHERE session_id = ? AND json_extract(data, '$.type') = 'tool' AND json_extract(data, '$.state.status') = 'error'").get(sessionId)?.count ?? 0;
  } catch {
    return 0;
  }
}

function recordOpenCodeToolEvidence(partData, evidence) {
  const tool = String(partData.tool ?? "");
  const input = toolInput(partData);
  if (tool === "skill") {
    addUnique(evidence.skills, input.name ?? input.skill ?? input.skillName ?? partData.name);
    return;
  }

  if ((tool === "write" || tool === "edit") && typeof input.filePath === "string") {
    const entry = { tool, filePath: input.filePath };
    if (isTestFilePath(input.filePath)) {
      evidence.timeline.firstTestWrite ??= entry;
      evidence.timeline.firstTddTrackedWrite ??= { ...entry, kind: "test" };
    } else if (isTddGuardedEditFile(input.filePath)) {
      evidence.timeline.firstSourceWrite ??= entry;
      evidence.timeline.firstTddTrackedWrite ??= { ...entry, kind: "production" };
    }
    updateTddOrder(evidence.timeline);
    return;
  }

  if (tool === "bash") {
    const command = input.command ?? input.cmd ?? partData.command;
    if (typeof command === "string" && isVerificationCommand(command)) {
      evidence.timeline.firstBashVerification ??= { tool, command };
    }
  }
}

function toolInput(partData) {
  return partData.input ?? partData.args ?? partData.state?.input ?? partData.state?.args ?? {};
}

function isTestFilePath(filePath) {
  return /(?:^|[/.\\_-])(test|spec)s?(?:[/.\\_-]|$)|(?:^|[/.\\])__tests__(?:[/.\\]|$)/i.test(filePath);
}

function isTddGuardedEditFile(filePath) {
  const normalized = String(filePath).replace(/\\/g, "/");
  if (normalized.includes("/.vela/") || normalized.includes("/docs/")) return false;
  return /\.(?:cjs|mjs|js|jsx|ts|tsx|css|scss|sass|less|vue|svelte|py|rb|go|rs|java|kt|cs|php|swift)$/i.test(normalized);
}

function isVerificationCommand(command) {
  return (
    /\b(pnpm|npm|yarn|bun|vitest|pytest|ruff|mypy|pyright|tsc|vite|node)\b/.test(command) &&
    (/\b(test|build|check|typecheck|lint)\b/.test(command) || command.includes(" -c "))
  );
}

function formatTimelineEntry(entry) {
  if (entry.command) {
    return entry.command;
  }
  return [entry.tool, entry.filePath ?? entry.command].filter(Boolean).join(" ");
}

function updateTddOrder(timeline) {
  if (timeline.firstTddTrackedWrite?.kind === "production") {
    timeline.tddOrder = "production_first";
    return;
  }
  if (timeline.firstTddTrackedWrite?.kind === "test") {
    timeline.tddOrder = "test_first";
  }
}

function formatTddOrder(order) {
  if (order === "production_first") {
    return "production edit before tracked test edit";
  }
  if (order === "test_first") {
    return "tracked test edit before production edit";
  }
  return String(order);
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
  const cloud = argv.includes("--cloud");
  const intervalIndex = argv.indexOf("--interval");
  const positionalTrace = argv.find((value) => {
    const text = String(value);
    return text.startsWith("vela_trace=") || (/^[0-9a-f-]{8,}:ses_/.test(text) && !text.startsWith("--"));
  });
  const positionalTask = argv.find((value, index) => {
    const text = String(value);
    const previous = argv[index - 1];
    return !text.startsWith("--") && !["--api", "--task", "--trace", "--session", "--interval"].includes(previous) && text !== positionalTrace;
  });
  const trace = traceIndex >= 0 ? argv[traceIndex + 1] : positionalTrace ?? env.VELA_TRACE;
  const parsedTrace = parseTraceArg(trace);
  return {
    help,
    latest,
    watch,
    json,
    cloud,
    intervalMs: Math.max(500, Number.parseInt(argv[intervalIndex + 1] ?? "2000", 10) || 2000),
    trace,
    taskId: taskIndex >= 0 ? argv[taskIndex + 1] : parsedTrace.taskId ?? positionalTask ?? env.VELA_CURRENT_TASK_ID ?? env.VELA_TASK_ID,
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
    agentSwitchEvents: 0,
    llmAgents: [],
    globalDeniedTools: [],
    planningContractInNonPlannerRequest: false,
    providerRetryErrors: [],
    mixedState: []
  };
}

function updateAgentStageDiagnostics(diagnostics, line) {
  const sessionAgent = line.includes("service=session ") ? extractField(line, "agent") : undefined;
  if (!diagnostics.sessionCreatedAgent && sessionAgent) {
    diagnostics.sessionCreatedAgent = sessionAgent;
  }

  if (line.includes("session.next.agent.switched")) {
    diagnostics.agentSwitchEvents += 1;
  }

  if (line.includes("service=llm")) {
    const agent = extractField(line, "agent");
    addUnique(diagnostics.llmAgents, agent);
    if (agent && agent !== "vela-plan" && includesPlanningContract(line)) {
      diagnostics.planningContractInNonPlannerRequest = true;
    }
  }

  for (const tool of line.matchAll(/"permission":"([^"]+)","pattern":"\*","action":"deny"/g)) {
    addUnique(diagnostics.globalDeniedTools, tool[1]);
  }

  if (line.includes("AI_APICallError") || line.includes("isRetryable")) {
    const retryable = line.includes('"isRetryable":true') || line.includes("isRetryable=true");
    const status = line.match(/"statusCode":(\d+)/)?.[1] ?? line.match(/statusCode=(\d+)/)?.[1];
    const marker = line.includes("litellm_cloud_proxy_error") ? "litellm_cloud_proxy_error" : "provider_error";
    addUnique(diagnostics.providerRetryErrors, [status, retryable ? "retryable" : "", marker].filter(Boolean).join(" "));
  }
}

function finalizeAgentStageDiagnostics(diagnostics) {
  if (diagnostics.planningContractInNonPlannerRequest) {
    diagnostics.mixedState.push("planning contract leaked into non-planner request");
  }
  if (diagnostics.globalDeniedTools.some((tool) => tool === "edit" || tool === "write" || tool === "bash")) {
    diagnostics.mixedState.push("Pilot session still has broad tool denies");
  }
  diagnostics.globalDeniedTools.sort();
}

function buildLocalTraceDiagnostics({ agentStageDiagnostics, planExists, planWriteDenials, planWritePermissions, verificationCommandDenials, openCodeSession }) {
  const findings = [];
  if (planWriteDenials.length > 0) {
    findings.push("plan write permission denied");
  }
  if (!planExists && planWritePermissions.length === 0) {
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
  const explorationGate = openCodeSession?.explorationGate;
  if (explorationGate?.selectedParallel && explorationGate.explorerTaskCallsAfterAnswer < 2) {
    findings.push(`parallel exploration selected but only ${explorationGate.explorerTaskCallsAfterAnswer} vela-explorer task call(s) observed`);
  }
  if (explorationGate?.selectedParallel && explorationGate.emptyExplorerTaskResultsAfterAnswer > 0) {
    findings.push(`parallel exploration had ${explorationGate.emptyExplorerTaskResultsAfterAnswer} empty vela-explorer task result(s)`);
  }
  const emptyReviewerResults = openCodeSession?.subagentResults?.filter((result) => result.subagentType === "vela-reviewer" && result.emptyResult).length ?? 0;
  if (emptyReviewerResults > 0) {
    findings.push(`review had ${emptyReviewerResults} empty vela-reviewer task result(s)`);
  }
  const childToolErrorResults = openCodeSession?.subagentResults?.filter((result) => result.childToolErrors > 0) ?? [];
  if (childToolErrorResults.length > 0) {
    findings.push(`subagent child sessions had tool errors: ${childToolErrorResults.length}`);
  }
  if ((openCodeSession?.toolErrors?.length ?? 0) > 0) {
    findings.push(`opencode tool errors observed: ${openCodeSession.toolErrors.length}`);
  }
  if (openCodeSession?.tddGate?.firstTddGuardedEditBeforeTdd) {
    findings.push("code/test/config edit occurred before loading test-driven-development skill");
  }
  if (openCodeSession?.timeline?.tddOrder === "production_first") {
    findings.push("production code edit occurred before first tracked test edit");
  }
  return {
    findings,
    stageSwitch: {
      agentSwitchEvents: agentStageDiagnostics.agentSwitchEvents,
      llmAgents: agentStageDiagnostics.llmAgents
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
      diagnostics.agentSwitchEvents > 0 ||
      diagnostics.llmAgents.length > 0 ||
      diagnostics.globalDeniedTools.length > 0 ||
      diagnostics.planningContractInNonPlannerRequest ||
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
  console.log(`Usage: pnpm run track-task -- [--latest] [--task <id>] [--trace <task:session>] [--api <base-url>] [--cloud] [--json] [--watch] [--interval <ms>]

Examples:
  pnpm run track-task -- --latest
  pnpm run track-task -- --task 075ba644-21ee-487b-9a56-43e65ded55f5
  pnpm run track-task -- --cloud 075ba644-21ee-487b-9a56-43e65ded55f5
  pnpm run track-task -- --trace vela_trace=075ba644-21ee-487b-9a56-43e65ded55f5:ses_17example
  pnpm run track-task -- vela_trace=075ba644-21ee-487b-9a56-43e65ded55f5:ses_17example
  pnpm run track-task -- 075ba644-21ee-487b-9a56-43e65ded55f5:ses_17example
  VELA_TRACE=075ba644-21ee-487b-9a56-43e65ded55f5:ses_17example pnpm run track-task
  VELA_API_BASE_URL=http://127.0.0.1:8787 pnpm run track-task -- --watch
  VELA_TASK_TRACE_API_BASE_URL=https://trace-worker.example.com pnpm run track-task -- --cloud --task 075ba644-21ee-487b-9a56-43e65ded55f5

Cloud mode:
  Prefer VELA_TASK_TRACE_API_BASE_URL for a gateway/Worker proxy that injects Cloudflare Access service token headers.
  Direct VELA_API_PUBLIC_URL or VELA_CLOUD_API_BASE_URL requires CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET.
`);
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const effectiveEnv = loadTrackTaskEnv(defaultProjectRoot, env);
  const args = parseArgs(argv, effectiveEnv);
  if (args.help) {
    printHelp();
    return;
  }

  const apiTarget = resolveApiTarget(argv, effectiveEnv);
  do {
    const inspection = args.trace || args.sessionId
      ? await loadTraceInspection({ apiBaseUrl: apiTarget.apiBaseUrl, taskId: args.taskId, sessionId: args.sessionId, requestHeaders: apiTarget.requestHeaders, localEvidence: !apiTarget.cloud })
      : await loadTaskInspection({ apiBaseUrl: apiTarget.apiBaseUrl, taskId: args.taskId, requestHeaders: apiTarget.requestHeaders });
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
