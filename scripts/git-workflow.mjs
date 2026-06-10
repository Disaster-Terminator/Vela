#!/usr/bin/env node
import { spawnSync as defaultSpawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_COMMAND_TIMEOUT_MS = 120_000;

export function committerHelpText() {
  return [
    "Vela committer",
    "",
    "Usage:",
    "  scripts/committer --add <file...> -- -m \"<type>: <message>\"",
    "  scripts/committer -m \"<type>: <message>\"",
    "",
    "What it does:",
    "  1. With --add, stages only the explicit files before -- using git add -- <file...>.",
    "  2. It never runs git add . and never stages unrelated files implicitly.",
    "  3. It checks git status --short, then runs git commit with the args after --.",
    "  4. It prints the committed short SHA on success.",
    "",
    "Use --add unless you have already staged the exact files yourself.",
    "",
    "Examples:",
    "  scripts/committer --add apps/api/src/index.ts apps/api/tests/api.test.ts -- -m \"fix: 收敛 PR-ready 门禁\"",
    "  scripts/committer -m \"docs: 更新 Vela 状态机说明\"",
    "",
    "Common mistakes:",
    "  - Missing -- after --add: the script cannot tell where file paths end and git commit args begin.",
    "  - Assuming commit auto-stages changes: it does not unless --add is provided."
  ].join("\n");
}

export function pusherHelpText() {
  return [
    "Vela pusher",
    "",
    "Usage:",
    "  scripts/pusher [git push args]",
    "",
    "What it does, in order:",
    "  1. git pull --rebase",
    "  2. bd dolt push",
    "  3. git push [git push args]",
    "  4. git status --short --branch",
    "",
    "The workflow fails if a step times out, the repository is dirty, or it is still ahead/behind after push.",
    "Set VELA_GIT_WORKFLOW_TIMEOUT_MS to override the per-step timeout.",
    "",
    "Examples:",
    "  scripts/pusher origin main",
    "  scripts/pusher"
  ].join("\n");
}

export function runCommitterWorkflow(args, options = {}) {
  const ctx = workflowContext(options);
  if (!args.length) {
    ctx.error(committerHelpText());
    return { status: 2 };
  }
  const parsed = parseCommitterArgs(args);
  if (parsed.error) {
    ctx.error(parsed.error);
    ctx.error(committerHelpText());
    return { status: 2 };
  }

  if (parsed.addFiles.length > 0) {
    const add = runCaptured("git", ["add", "--", ...parsed.addFiles], ctx);
    if (add.status !== 0) return add;
  }

  const status = runCaptured("git", ["status", "--short"], ctx);
  if (status.status !== 0) return status;
  if (!String(status.stdout ?? "").trim()) {
    ctx.error("[committer] no working tree changes detected");
    return { status: 1 };
  }

  const commit = runCaptured("git", ["commit", ...parsed.commitArgs], ctx);
  if (commit.status !== 0) return commit;

  const sha = runCaptured("git", ["rev-parse", "--short", "HEAD"], ctx);
  if (sha.status !== 0) return sha;
  ctx.log(`[committer] committed ${String(sha.stdout ?? "").trim()}`);
  return { status: 0 };
}

function parseCommitterArgs(args) {
  const addIndex = args.indexOf("--add");
  if (addIndex < 0) {
    return { addFiles: [], commitArgs: args };
  }

  const separatorIndex = args.indexOf("--", addIndex + 1);
  if (separatorIndex < 0) {
    return { addFiles: [], commitArgs: [], error: "[committer] --add requires -- before git commit args" };
  }

  const addFiles = args.slice(addIndex + 1, separatorIndex);
  const commitArgs = [...args.slice(0, addIndex), ...args.slice(separatorIndex + 1)];
  if (addFiles.length === 0) {
    return { addFiles: [], commitArgs: [], error: "[committer] --add requires at least one file" };
  }
  if (commitArgs.length === 0) {
    return { addFiles: [], commitArgs: [], error: "[committer] missing git commit args" };
  }
  return { addFiles, commitArgs };
}

export function runPusherWorkflow(args, options = {}) {
  const ctx = workflowContext(options);
  for (const [command, commandArgs] of [
    ["git", ["pull", "--rebase"]],
    ["bd", ["dolt", "push"]],
    ["git", ["push", ...args]]
  ]) {
    ctx.log(`[pusher] running ${command} ${commandArgs.join(" ")}`);
    const result = runCaptured(command, commandArgs, ctx);
    if (result.status !== 0) return result;
    ctx.log(`[pusher] ok ${command} ${commandArgs.join(" ")}`);
  }

  const status = runCaptured("git", ["status", "--short", "--branch"], ctx);
  if (status.status !== 0) return status;
  const lines = String(status.stdout ?? "").trim().split(/\r?\n/).filter(Boolean);
  const branchLine = lines[0] ?? "";
  const dirty = lines.length > 1;
  const diverged = /\[(ahead|behind|gone)/.test(branchLine);
  if (dirty || diverged) {
    ctx.error("[pusher] repository is not clean after push");
    ctx.error(String(status.stdout ?? "").trimEnd());
    return { status: 1 };
  }
  ctx.log("[pusher] clean and up to date");
  return { status: 0 };
}

function workflowContext(options) {
  return {
    cwd: options.cwd ?? projectRoot,
    env: options.env ?? process.env,
    spawnSync: options.spawnSync ?? defaultSpawnSync,
    timeoutMs: commandTimeoutMs(options),
    log: options.log ?? console.log,
    error: options.error ?? console.error
  };
}

function commandTimeoutMs(options) {
  if (Number.isFinite(options.timeoutMs) && options.timeoutMs > 0) return options.timeoutMs;
  const parsed = Number(options.env?.VELA_GIT_WORKFLOW_TIMEOUT_MS ?? process.env.VELA_GIT_WORKFLOW_TIMEOUT_MS);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_COMMAND_TIMEOUT_MS;
}

function runCaptured(command, args, ctx) {
  const result = ctx.spawnSync(command, args, {
    cwd: ctx.cwd,
    env: ctx.env,
    shell: false,
    stdio: "pipe",
    encoding: "utf8",
    timeout: ctx.timeoutMs,
    maxBuffer: 10 * 1024 * 1024
  });
  const status = result.status ?? (result.error ? 1 : 0);
  if (status !== 0) {
    ctx.error(`[workflow] failed ${command} ${args.join(" ")}`);
    if (result.error?.code === "ETIMEDOUT") {
      ctx.error(`[workflow] timed out after ${ctx.timeoutMs}ms`);
    }
    printCapturedOutput(result, ctx.error);
  }
  return { ...result, status };
}

function printCapturedOutput(result, error) {
  if (result.error) {
    error(String(result.error.stack ?? result.error.message ?? result.error));
  }
  for (const value of [result.stdout, result.stderr]) {
    const text = typeof value === "string" ? value.trimEnd() : "";
    if (text) {
      error(text);
    }
  }
}
