#!/usr/bin/env node
import { spawnSync as defaultSpawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function runCommitterWorkflow(args, options = {}) {
  const ctx = workflowContext(options);
  if (!args.length) {
    ctx.error("Usage: node scripts/committer [--add <file...> --] [git commit args]");
    return { status: 2 };
  }
  const parsed = parseCommitterArgs(args);
  if (parsed.error) {
    ctx.error(parsed.error);
    ctx.error("Usage: node scripts/committer [--add <file...> --] [git commit args]");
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
    log: options.log ?? console.log,
    error: options.error ?? console.error
  };
}

function runCaptured(command, args, ctx) {
  const result = ctx.spawnSync(command, args, {
    cwd: ctx.cwd,
    env: ctx.env,
    shell: false,
    stdio: "pipe",
    encoding: "utf8"
  });
  const status = result.status ?? (result.error ? 1 : 0);
  if (status !== 0) {
    ctx.error(`[workflow] failed ${command} ${args.join(" ")}`);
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
