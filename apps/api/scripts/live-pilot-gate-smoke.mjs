#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { loadTraceInspection, parseTraceArg, resolveApiBaseUrl } from "./track-task.mjs";

const defaultRequirement =
  "Article 增加 status 枚举（draft/published），编辑器新增“保存草稿”，列表默认过滤 draft，个人主页增加 Drafts Tab";

export function parsePilotGateArgs(argv = []) {
  const valueAfter = (flag) => {
    const index = argv.indexOf(flag);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  return {
    apiBaseUrl: valueAfter("--api"),
    trace: valueAfter("--trace"),
    requirement: valueAfter("--requirement") ?? defaultRequirement,
    requireQuestion: !argv.includes("--allow-plan-without-question"),
    timeoutMs: Math.max(1_000, Number.parseInt(valueAfter("--timeout-ms") ?? "180000", 10) || 180000),
    intervalMs: Math.max(500, Number.parseInt(valueAfter("--interval-ms") ?? "2000", 10) || 2000),
    help: argv.includes("--help") || argv.includes("-h")
  };
}

export async function runPilotGateTraceSmoke({
  apiBaseUrl,
  trace,
  requireQuestion = true,
  fetchImpl = fetch,
  loadInspection = loadTraceInspection
} = {}) {
  const parsed = parseTraceArg(trace);
  const taskId = requireString(parsed.taskId, "trace task id");
  const baseUrl = (apiBaseUrl ?? resolveApiBaseUrl([], process.env)).replace(/\/+$/, "");
  const inspection = await loadInspection({
    apiBaseUrl: baseUrl,
    taskId,
    sessionId: parsed.sessionId,
    fetchImpl
  });
  const questions = collectQuestionItemsFromInspection(inspection);
  if (requireQuestion && questions.length === 0 && hasApiInspectionErrors(inspection) && (inspection.localTrace?.questionAskedEvidence?.length ?? 0) > 0) {
    throw new Error(
      formatPilotGateFailure({
        taskId,
        verdict: {
          status: "failed",
          reason: "question_payload_unavailable",
          detail: `Trace smoke observed a question tool call locally, but could not load task question payloads from ${baseUrl}. Pass the active Vela API with --api or VELA_API_BASE_URL.`
        },
        localTrace: inspection.localTrace
      })
    );
  }
  const verdict = evaluatePilotGateEvidence(inspection.localTrace, {
    requireQuestion,
    questions
  });
  if (verdict.status === "passed") {
    return { ok: true, apiBaseUrl: baseUrl, taskId, verdict, localTrace: summarizeLocalTrace(inspection.localTrace) };
  }
  throw new Error(formatPilotGateFailure({ taskId, verdict, localTrace: inspection.localTrace }));
}

export async function runLivePilotGateSmoke({
  apiBaseUrl,
  requirement = defaultRequirement,
  requireQuestion = true,
  timeoutMs = 180_000,
  intervalMs = 2_000,
  fetchImpl = fetch
} = {}) {
  const baseUrl = (apiBaseUrl ?? resolveApiBaseUrl([], process.env)).replace(/\/+$/, "");
  const created = await requestJson(fetchImpl, "POST", `${baseUrl}/api/tasks`, { requirement });
  const taskId = requireString(created.task?.id, "task.id");
  const deadline = Date.now() + timeoutMs;
  let lastInspection;

  while (Date.now() <= deadline) {
    lastInspection = await loadTraceInspection({ apiBaseUrl: baseUrl, taskId, fetchImpl });
    const verdict = evaluatePilotGateEvidence(lastInspection.localTrace, {
      requireQuestion,
      questions: collectQuestionItemsFromInspection(lastInspection)
    });
    if (verdict.status === "passed") {
      return { ok: true, apiBaseUrl: baseUrl, taskId, verdict, localTrace: summarizeLocalTrace(lastInspection.localTrace) };
    }
    if (verdict.status === "failed") {
      throw new Error(formatPilotGateFailure({ taskId, verdict, localTrace: lastInspection.localTrace }));
    }
    await sleep(Math.min(intervalMs, Math.max(0, deadline - Date.now())));
  }

  const finalInspection = await loadTraceInspection({ apiBaseUrl: baseUrl, taskId, fetchImpl });
  const finalVerdict = evaluatePilotGateEvidence(finalInspection.localTrace, {
    requireQuestion,
    questions: collectQuestionItemsFromInspection(finalInspection)
  });
  if (finalVerdict.status === "passed") {
    return { ok: true, apiBaseUrl: baseUrl, taskId, verdict: finalVerdict, localTrace: summarizeLocalTrace(finalInspection.localTrace) };
  }
  const finalTrace = finalInspection.localTrace ?? lastInspection?.localTrace;
  throw new Error(
    formatPilotGateFailure({
      taskId,
      verdict: {
        status: "failed",
        reason: "timeout",
        detail: "Pilot gate did not observe a question tool call or a Vela plan before timeout."
      },
      localTrace: finalTrace
    })
  );
}

export function evaluatePilotGateEvidence(localTrace, { requireQuestion = false, questions = [] } = {}) {
  if (!localTrace) {
    return { status: "pending", reason: "missing_trace" };
  }
  if (localTrace.agentStageDiagnostics?.sessionCreatedAgent && localTrace.agentStageDiagnostics.sessionCreatedAgent !== "vela-pilot") {
    return {
      status: "failed",
      reason: "wrong_agent",
      detail: `expected vela-pilot, saw ${localTrace.agentStageDiagnostics.sessionCreatedAgent}`
    };
  }
  const questionQuality = evaluateQuestionQuality(questions);
  if (questionQuality.unsafeClientOnlyPersistence.length > 0) {
    return {
      status: "failed",
      reason: "unsafe_client_only_persistence_question",
      detail: `Pilot recommended client-only state for product persistence: ${questionQuality.unsafeClientOnlyPersistence.map(formatQuestionSummary).join(" | ")}`
    };
  }
  if (questionQuality.nonPmFacing.length > 0) {
    return {
      status: "failed",
      reason: "non_pm_facing_question",
      detail: `Pilot asked implementation-owned questions: ${questionQuality.nonPmFacing.map(formatQuestionSummary).join(" | ")}`
    };
  }
  if (questionQuality.lowQuality.length > 0) {
    return {
      status: "failed",
      reason: "low_quality_question",
      detail: `Pilot bundled product decisions instead of asking focused questions: ${questionQuality.lowQuality.map(formatQuestionSummary).join(" | ")}`
    };
  }
  const hasQuestionContent = Array.isArray(questions) && questions.length > 0;
  const hasPmQuestion = questionQuality.pmFacingCount > 0;
  if (hasPmQuestion || (!hasQuestionContent && localTrace.questionAskedEvidence?.length > 0)) {
    return { status: "passed", reason: "question_tool_called" };
  }
  if (requireQuestion && localTrace.plan?.exists) {
    return {
      status: "failed",
      reason: "plan_without_question",
      detail: "Pilot wrote a Vela plan for a non-trivial product task before using the OpenCode question tool."
    };
  }
  const toolCounts = localTrace.openCodeSession?.toolCounts ?? {};
  if (requireQuestion && ((toolCounts.write ?? 0) > 0 || (toolCounts.edit ?? 0) > 0)) {
    return {
      status: "failed",
      reason: "write_before_question",
      detail: "Pilot wrote files for a non-trivial product task before using the OpenCode question tool."
    };
  }
  if (localTrace.plan?.exists) {
    return { status: "passed", reason: localTrace.plan.ready ? "plan_ready" : "plan_written" };
  }
  if (localTrace.openCodeSession?.blockingPlainText) {
    return {
      status: "failed",
      reason: "blocking_plain_text",
      detail: "Pilot stopped on plain assistant text instead of using the OpenCode question tool or writing the Vela plan."
    };
  }
  if (localTrace.openCodeSession?.assistantTextStop && !localTrace.plan?.exists && (localTrace.questionAskedEvidence?.length ?? 0) === 0) {
    return {
      status: "failed",
      reason: "assistant_text_stop_without_gate",
      detail: "Pilot stopped with assistant text but no question tool evidence and no Vela plan."
    };
  }
  return { status: "pending", reason: "agent_still_working" };
}

export function collectQuestionItemsFromInspection(inspection = {}) {
  const events = [
    ...(Array.isArray(inspection.events?.events) ? inspection.events.events : []),
    ...(Array.isArray(inspection.snapshot?.events) ? inspection.snapshot.events : [])
  ];
  const seen = new Set();
  const questions = [];
  for (const event of events) {
    const payload = event?.payload ?? {};
    const questionId = payload.questionId ?? event?.id ?? "";
    const items = Array.isArray(payload.questions) ? payload.questions : [];
    for (const [index, item] of items.entries()) {
      const key = `${questionId}:${index}:${item?.header ?? ""}:${item?.question ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      questions.push({ ...item, questionId });
    }
  }
  return questions;
}

export function evaluateQuestionQuality(questions = []) {
  const unsafeClientOnlyPersistence = [];
  const nonPmFacing = [];
  const lowQuality = [];
  let pmFacingCount = 0;
  for (const question of questions) {
    if (isVelaControlQuestion(question)) continue;
    if (isUnsafeClientOnlyPersistenceQuestion(question)) {
      unsafeClientOnlyPersistence.push(question);
      continue;
    }
    if (isImplementationOwnedQuestion(question)) {
      nonPmFacing.push(question);
      continue;
    }
    if (isBundledSolutionApprovalQuestion(question)) {
      lowQuality.push(question);
      continue;
    }
    pmFacingCount += 1;
  }
  return { pmFacingCount, nonPmFacing, lowQuality, unsafeClientOnlyPersistence };
}

export function formatPilotGateSmokeSummary(summary) {
  return [
    "Vela live Pilot gate smoke",
    `ok: ${summary.ok}`,
    `api: ${summary.apiBaseUrl}`,
    `taskId: ${summary.taskId}`,
    `verdict: ${summary.verdict.reason}`,
    `session: ${summary.localTrace.sessionId ?? "(unknown)"}`,
    `plan.exists: ${summary.localTrace.planExists}`,
    `plan.ready: ${summary.localTrace.planReady}`,
    `question.calls: ${summary.localTrace.questionAskedEvidence}`,
    `assistant.text.stop: ${summary.localTrace.assistantTextStop}`,
    `blocking.plain.text: ${summary.localTrace.blockingPlainText}`
  ].join("\n");
}

function summarizeLocalTrace(localTrace) {
  return {
    sessionId: localTrace?.sessionId,
    planExists: Boolean(localTrace?.plan?.exists),
    planReady: Boolean(localTrace?.plan?.ready),
    questionAskedEvidence: localTrace?.questionAskedEvidence?.length ?? 0,
    assistantTextStop: Boolean(localTrace?.openCodeSession?.assistantTextStop),
    blockingPlainText: Boolean(localTrace?.openCodeSession?.blockingPlainText),
    toolCounts: localTrace?.openCodeSession?.toolCounts ?? {}
  };
}

function hasApiInspectionErrors(inspection) {
  return Array.isArray(inspection?.errors) && inspection.errors.some((error) => error?.name === "api");
}

function isVelaControlQuestion(question) {
  return question?.header === "Vela 下一步" || question?.question === "计划已生成，下一步怎么处理？";
}

function isImplementationOwnedQuestion(question) {
  const text = [
    question?.header,
    question?.question,
    ...(Array.isArray(question?.options)
      ? question.options.flatMap((option) => [option?.label, option?.description])
      : [])
  ]
    .filter(Boolean)
    .join(" ");
  return /(?:路由风格|路由设计|后端路由|API\s*路由|接口路由|端点|endpoint|HTTP\s*方法|POST\s*\/|DELETE\s*\/|toggle\s*端点|单一\s*toggle|数据库|数据表|表\/字段|迁移形状|migration|controller|handler|service\s*组织|model\s*组织|测试实现方式|测试框架|mock\s*策略)/i.test(text);
}

function isBundledSolutionApprovalQuestion(question) {
  const options = Array.isArray(question?.options) ? question.options : [];
  if (options.length === 0 || options.length > 2) return false;
  const hasCatchAllOption = options.some((option) => /(?:其他方案|不同.*想法|另行说明|自定义|详细说明)/i.test(`${option?.label ?? ""} ${option?.description ?? ""}`));
  if (!hasCatchAllOption) return false;
  const promptText = `${question?.header ?? ""} ${question?.question ?? ""}`;
  const promptSaysMany = /(?:几个|多个|一组|若干|以下).{0,12}(?:问题|决策|取舍)|(?:问题|决策|取舍).{0,12}(?:几个|多个|一组|若干)/.test(promptText);
  const denseOptionDescriptions = options.some((option) => {
    const description = String(option?.description ?? "");
    const sentenceCount = (description.match(/[。；;.!?]/g) ?? []).length;
    const commaCount = (description.match(/[，,]/g) ?? []).length;
    return sentenceCount >= 2 || commaCount >= 3;
  });
  return promptSaysMany || denseOptionDescriptions;
}

function isUnsafeClientOnlyPersistenceQuestion(question) {
  const text = [
    question?.header,
    question?.question,
    ...(Array.isArray(question?.options)
      ? question.options.flatMap((option) => [option?.label, option?.description])
      : [])
  ]
    .filter(Boolean)
    .join(" ");
  const recommendsClientOnly = /(?:Recommended|推荐).{0,80}(?:localStorage|setTimeout|纯前端|零后端|仅本机|本机原型|客户端缓存)|(?:localStorage|setTimeout|纯前端|零后端|仅本机|客户端缓存).{0,80}(?:Recommended|推荐)/i.test(text);
  if (!recommendsClientOnly) return false;
  return /(?:草稿|定时发布|发布状态|权限|可见性|跨用户|跨设备|持久化|审计|恢复|刷新后|可靠|服务端调度)/i.test(text);
}

function formatQuestionSummary(question) {
  const header = question?.header ? `${question.header}: ` : "";
  return `${header}${String(question?.question ?? "").replace(/\s+/g, " ").trim()}`.slice(0, 220);
}

function formatPilotGateFailure({ taskId, verdict, localTrace }) {
  return [
    `Pilot gate smoke failed for task ${taskId}: ${verdict.reason}`,
    verdict.detail,
    `session: ${localTrace?.sessionId ?? "(unknown)"}`,
    `plan.exists: ${Boolean(localTrace?.plan?.exists)}`,
    `question.calls: ${localTrace?.questionAskedEvidence?.length ?? 0}`,
    `assistant.text.stop: ${Boolean(localTrace?.openCodeSession?.assistantTextStop)}`,
    `blocking.plain.text: ${Boolean(localTrace?.openCodeSession?.blockingPlainText)}`,
    localTrace?.openCodeSession?.finalAssistantText ? `assistant.final: ${localTrace.openCodeSession.finalAssistantText}` : undefined
  ]
    .filter(Boolean)
    .join("\n");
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
    throw new Error(`Pilot gate smoke missing string field: ${field}`);
  }
  return value;
}

function printHelp() {
  console.log(`Usage: pnpm run smoke:pilot-gate -- [--api <base-url>] [--trace <vela_trace>] [--requirement <text>] [--allow-plan-without-question] [--timeout-ms <ms>] [--interval-ms <ms>]

Examples:
  pnpm run smoke:pilot-gate -- --api http://127.0.0.1:8787
  pnpm run smoke:pilot-gate -- --trace vela_trace=<task-id>:<session-id>
`);
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const args = parsePilotGateArgs(argv);
  if (args.help) {
    printHelp();
    return;
  }
  if (args.trace) {
    const summary = await runPilotGateTraceSmoke({
      apiBaseUrl: args.apiBaseUrl ?? resolveApiBaseUrl(argv, env),
      trace: args.trace,
      requireQuestion: args.requireQuestion
    });
    console.log(formatPilotGateSmokeSummary(summary));
    return;
  }
  const summary = await runLivePilotGateSmoke({
    apiBaseUrl: args.apiBaseUrl ?? resolveApiBaseUrl(argv, env),
    requirement: args.requirement,
    requireQuestion: args.requireQuestion,
    timeoutMs: args.timeoutMs,
    intervalMs: args.intervalMs
  });
  console.log(formatPilotGateSmokeSummary(summary));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
