#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { resolveApiBaseUrl } from "./track-task.mjs";
import { runLiveP0Smoke } from "./live-p0-smoke.mjs";

export const competitionWorkflowCases = [
  {
    id: "l1-article-word-count",
    level: "L1",
    requirement: "文章详情页在正文下方新增字数统计，并展示预计阅读时间。正文为空时显示 0 字。",
    expectedFiles: ["frontend/src/routes/Article/Article.jsx"]
  },
  {
    id: "l2-popular-tags-highlight",
    level: "L2",
    requirement: "把 Popular Tags 侧边栏前 5 个标签加上高亮标记，并保持标签点击行为不变。",
    expectedFiles: ["frontend/src/components/PopularTags/PopularTags.jsx"]
  },
  {
    id: "l2-profile-about-tab",
    level: "L2",
    requirement: "在个人主页新增 About Me Tab，展示用户 bio；bio 为空时展示稳定空状态。",
    expectedFiles: ["frontend/src/routes/Profile/Profile.jsx"]
  },
  {
    id: "l2-comment-likes",
    level: "L2",
    requirement: "给文章评论增加点赞功能：登录用户可以点赞评论，评论响应和评论列表都展示点赞状态和点赞数量。",
    requiredVerifierCommands: ["npm run test"],
    expectedFiles: [
      "backend/controllers/comments.js",
      "backend/models/Comment.js",
      "backend/migrations/20220129141319-create-comment.js",
      "frontend/src/components/CommentList/CommentList.jsx"
    ]
  }
];

const requiredArtifactKinds = [
  "requirement",
  "dsl",
  "skill_match",
  "context_manifest",
  "delivery_plan",
  "opencode_execution",
  "change_artifact",
  "verify_report"
];

/**
 * @param {string[]} argv
 */
export function parseWorkflowEvalArgs(argv = []) {
  const valueAfter = (flag) => {
    const index = argv.indexOf(flag);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  return {
    apiBaseUrl: valueAfter("--api"),
    caseId: valueAfter("--case") ?? "all",
    createPr: argv.includes("--create-pr"),
    autoRuntimeQuestions: argv.includes("--auto-runtime-questions"),
    permissionReply: normalizePermissionReply(valueAfter("--permission-reply")),
    timeoutMs: Math.max(1_000, Number.parseInt(valueAfter("--timeout-ms") ?? "900000", 10) || 900000),
    intervalMs: Math.max(500, Number.parseInt(valueAfter("--interval-ms") ?? "2000", 10) || 2000),
    help: argv.includes("--help") || argv.includes("-h")
  };
}

/**
 * @param {{
 *   apiBaseUrl?: string;
 *   caseId?: string;
 *   createPr?: boolean;
 *   autoRuntimeQuestions?: boolean;
 *   permissionReply?: "once" | "always" | "reject";
 *   timeoutMs?: number;
 *   intervalMs?: number;
 *   fetchImpl?: typeof fetch;
 * }} [options]
 */
export async function runCompetitionWorkflowEval({
  apiBaseUrl,
  caseId = "all",
  createPr = false,
  autoRuntimeQuestions = false,
  permissionReply,
  timeoutMs = 900_000,
  intervalMs = 2_000,
  fetchImpl = fetch
} = {}) {
  const baseUrl = (apiBaseUrl ?? resolveApiBaseUrl([], process.env)).replace(/\/+$/, "");
  const cases = selectedCases(caseId);
  const results = [];

  for (const workflowCase of cases) {
    const smoke = await runLiveP0Smoke({
      apiBaseUrl: baseUrl,
      requirement: workflowCase.requirement,
      createPr,
      autoRuntimeQuestions,
      permissionReply,
      timeoutMs,
      intervalMs,
      fetchImpl
    });
    const snapshot = await requestJson(fetchImpl, "GET", `${baseUrl}/api/tasks/${encodeURIComponent(smoke.taskId)}/snapshot`);
    const evaluation = evaluateWorkflowSnapshot({ workflowCase, snapshot, requireCreatedPr: createPr });
    results.push({
      ...evaluation,
      taskId: smoke.taskId,
      stage: smoke.stage,
      prStatus: snapshot.pr?.status ?? "not_ready",
      prUrl: typeof snapshot.pr?.url === "string" ? snapshot.pr.url : null,
      caseId: workflowCase.id,
      level: workflowCase.level
    });
  }

  const failed = results.filter((result) => result.status === "failed");
  if (failed.length > 0) {
    const details = failed.map((result) => `${result.caseId}: ${result.issues.join("; ")}`).join("\n");
    throw new Error(`Competition workflow eval failed:\n${details}`);
  }

  return { ok: true, apiBaseUrl: baseUrl, results };
}

export function evaluateWorkflowSnapshot({ workflowCase, snapshot, requireCreatedPr = false }) {
  const issues = [];
  const artifactKinds = new Set(Array.isArray(snapshot.artifacts) ? snapshot.artifacts.map((artifact) => artifact?.kind).filter(Boolean) : []);
  for (const kind of requiredArtifactKinds) {
    if (!artifactKinds.has(kind)) {
      issues.push(`missing artifact: ${kind}`);
    }
  }

  if (!snapshot.plan) {
    issues.push("missing product-facing delivery plan");
  } else {
    if (!Array.isArray(snapshot.plan.files) || snapshot.plan.files.length === 0) {
      issues.push("delivery plan has no target files");
    }
    if (!Array.isArray(snapshot.plan.steps) || snapshot.plan.steps.length === 0) {
      issues.push("delivery plan has no steps");
    }
    if (!Array.isArray(snapshot.plan.verifyCommands) || snapshot.plan.verifyCommands.length === 0) {
      issues.push("delivery plan has no verifier commands");
    }
    if (containsInternalPromptText([snapshot.plan.goal, ...(snapshot.plan.steps ?? [])].join("\n"))) {
      issues.push("delivery plan leaks internal prompt text");
    }
  }

  const evidence = snapshot.evidence ?? {};
  const plannedFiles = arrayOfStrings(evidence.plannedFiles);
  const contextFiles = arrayOfStrings(evidence.contextFiles);
  const changedFiles = arrayOfStrings(evidence.changedFiles);
  if (contextFiles.length === 0) {
    issues.push("missing context evidence files");
  }
  if (plannedFiles.length === 0) {
    issues.push("missing planned files evidence");
  }
  if (changedFiles.length === 0) {
    issues.push("missing changed files evidence");
  }
  for (const expectedFile of workflowCase.expectedFiles ?? []) {
    if (!plannedFiles.includes(expectedFile) && !changedFiles.includes(expectedFile)) {
      issues.push(`expected file not planned or changed: ${expectedFile}`);
    }
  }

  const diff = snapshot.diff ?? {};
  if (!Array.isArray(diff.files) || diff.files.length === 0) {
    issues.push("missing diff files");
  }
  if (diff.source !== "change_artifact") {
    issues.push(`diff source is not change_artifact: ${String(diff.source ?? "missing")}`);
  }
  if (typeof diff.unifiedDiff === "string" && /mock|fake/i.test(diff.unifiedDiff)) {
    issues.push("diff contains mock/fake marker");
  }

  const verify = snapshot.verify ?? {};
  if (verify.status !== "passed") {
    issues.push(`verify status is not passed: ${String(verify.status ?? "missing")}`);
  }
  const verifyCommands = Array.isArray(verify.commands) ? verify.commands : [];
  const requiredVerifyCommands = verifyCommands.filter((command) => command?.required !== false);
  if (
    verifyCommands.length === 0 ||
    requiredVerifyCommands.length === 0 ||
    requiredVerifyCommands.some((command) => command?.status !== "passed")
  ) {
    issues.push("missing passed verifier commands");
  }
  for (const requiredVerifierCommand of workflowCase.requiredVerifierCommands ?? []) {
    if (!verifyCommands.some((command) => commandText(command).includes(requiredVerifierCommand))) {
      issues.push(`missing demand-level verifier command matching: ${requiredVerifierCommand}`);
    }
  }

  const pr = snapshot.pr ?? {};
  if (!["ready", "created"].includes(String(pr.status ?? ""))) {
    issues.push(`PR handoff is not ready or created: ${String(pr.status ?? "missing")}`);
  }
  if (requireCreatedPr && (!artifactKinds.has("pr_artifact") || pr.status !== "created")) {
    issues.push("created PR artifact is required");
  }

  return {
    status: issues.length === 0 ? "passed" : "failed",
    issues
  };
}

export function formatCompetitionWorkflowEvalSummary(summary) {
  return [
    "Vela competition workflow eval",
    `ok: ${summary.ok}`,
    `api: ${summary.apiBaseUrl}`,
    ...summary.results.map((result) =>
      `${result.level} ${result.caseId}: ${result.status} task=${result.taskId} stage=${result.stage} pr=${result.prStatus ?? "unknown"}`
    )
  ].join("\n");
}

function selectedCases(caseId) {
  if (caseId === "all") {
    return competitionWorkflowCases;
  }
  const workflowCase = competitionWorkflowCases.find((candidate) => candidate.id === caseId);
  if (!workflowCase) {
    throw new Error(`Unknown workflow eval case: ${caseId}`);
  }
  return [workflowCase];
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

function arrayOfStrings(value) {
  return Array.isArray(value) ? value.map(String).filter(Boolean) : [];
}

function containsInternalPromptText(text) {
  return /\byou are\b|system prompt|developer message|internal prompt|execute only the accepted delivery plan/i.test(text);
}

function commandText(command) {
  return typeof command?.command === "string" ? command.command : "";
}

function normalizePermissionReply(value) {
  return value === "once" || value === "always" || value === "reject" ? value : undefined;
}

function printHelp() {
  console.log(`Usage: pnpm run eval:workflow -- [--api <base-url>] [--case all|case-id] [--create-pr] [--auto-runtime-questions] [--permission-reply once|always|reject]

Cases:
${competitionWorkflowCases.map((workflowCase) => `  ${workflowCase.id} (${workflowCase.level})`).join("\n")}
`);
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const args = parseWorkflowEvalArgs(argv);
  if (args.help) {
    printHelp();
    return;
  }
  const summary = await runCompetitionWorkflowEval({
    apiBaseUrl: args.apiBaseUrl ?? resolveApiBaseUrl(argv, env),
    caseId: args.caseId,
    createPr: args.createPr,
    autoRuntimeQuestions: args.autoRuntimeQuestions,
    permissionReply: args.permissionReply,
    timeoutMs: args.timeoutMs,
    intervalMs: args.intervalMs
  });
  console.log(formatCompetitionWorkflowEvalSummary(summary));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
