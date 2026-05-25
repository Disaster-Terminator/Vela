#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

/**
 * @typedef {{
 *   help?: boolean;
 *   repo?: string;
 *   worktrees?: string;
 *   opencode?: string;
 *   port?: string;
 *   db?: string;
 *   prepare?: string;
 *   agent?: string;
 * }} DevRuntimeArgs
 */

/**
 * @param {string[]} argv
 * @returns {DevRuntimeArgs}
 */
export function parseDevRuntimeArgs(argv) {
  const tokens = argv ?? [];
  const valueAfter = (flag) => {
    const index = tokens.indexOf(flag);
    return index >= 0 ? tokens[index + 1] : undefined;
  };
  return {
    help: tokens.includes("--help") || tokens.includes("-h"),
    repo: valueAfter("--repo"),
    worktrees: valueAfter("--worktrees"),
    opencode: valueAfter("--opencode"),
    port: valueAfter("--port"),
    db: valueAfter("--db"),
    prepare: valueAfter("--prepare"),
    agent: valueAfter("--agent")
  };
}

/**
 * @param {DevRuntimeArgs} [args]
 * @param {Record<string, string | undefined>} [env]
 * @param {string} [root]
 */
export function buildRuntimeDevEnv(args, env = process.env, root = projectRoot) {
  const runtimeArgs = args ?? {};
  const repoPath = resolvePath(runtimeArgs.repo ?? env.VELA_SANDBOX_REPO_PATH, root);
  if (!repoPath) {
    throw new Error("Missing sandbox repo. Pass --repo <path> or set VELA_SANDBOX_REPO_PATH.");
  }
  if (!existsSync(repoPath)) {
    throw new Error(`Sandbox repo does not exist: ${repoPath}`);
  }

  return {
    ...env,
    VELA_PROJECT_ROOT: env.VELA_PROJECT_ROOT ?? root,
    VELA_REQUIRE_RUNTIME: "1",
    VELA_DATABASE_PATH: resolvePath(runtimeArgs.db ?? env.VELA_DATABASE_PATH ?? ".vela/dev.db", root),
    VELA_SANDBOX_REPO_PATH: repoPath,
    VELA_WORKTREE_ROOT: runtimeArgs.worktrees ?? env.VELA_WORKTREE_ROOT ?? ".vela/worktrees",
    VELA_OPENCODE_SERVER_URL: runtimeArgs.opencode ?? env.VELA_OPENCODE_SERVER_URL ?? "http://127.0.0.1:4096",
    VELA_API_PORT: runtimeArgs.port ?? env.VELA_API_PORT ?? "8787",
    ...(runtimeArgs.prepare || env.VELA_WORKTREE_PREPARE_COMMAND
      ? { VELA_WORKTREE_PREPARE_COMMAND: runtimeArgs.prepare ?? env.VELA_WORKTREE_PREPARE_COMMAND }
      : {}),
    ...(runtimeArgs.agent || env.VELA_OPENCODE_AGENT
      ? { VELA_OPENCODE_AGENT: runtimeArgs.agent ?? env.VELA_OPENCODE_AGENT }
      : {})
  };
}

/**
 * @param {string | undefined} value
 * @param {string} root
 */
function resolvePath(value, root) {
  if (!value) {
    return undefined;
  }
  return value.startsWith("/") ? value : resolve(root, value);
}

function printHelp() {
  console.log(`Usage: pnpm run dev:runtime -- --repo <path> [--opencode http://127.0.0.1:4096] [--port 8787]

Examples:
  pnpm run dev:runtime -- --repo ../conduit-realworld-example-app
  pnpm run dev:runtime -- --repo /path/to/conduit-realworld-example-app --prepare "npm install --ignore-scripts"
`);
}

/**
 * @param {string[]} argv
 * @param {NodeJS.ProcessEnv} env
 */
async function main(argv, env = process.env) {
  const args = parseDevRuntimeArgs(argv ?? process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  const runtimeEnv = buildRuntimeDevEnv(args, env);
  console.log(`Starting Vela API on http://127.0.0.1:${runtimeEnv.VELA_API_PORT}`);
  console.log(`Sandbox repo: ${runtimeEnv.VELA_SANDBOX_REPO_PATH}`);
  console.log(`OpenCode server: ${runtimeEnv.VELA_OPENCODE_SERVER_URL}`);

  const child = spawn("pnpm", ["--filter", "@vela/api", "dev"], {
    cwd: projectRoot,
    env: runtimeEnv,
    stdio: "inherit"
  });

  child.on("exit", (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exitCode = code ?? 0;
  });
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
