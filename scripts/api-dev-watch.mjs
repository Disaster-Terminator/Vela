import { spawn, spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packages = [
  "@vela/core",
  "@vela/opencode-runner",
  "@vela/pr",
  "@vela/repo-runner",
  "@vela/storage",
  "@vela/verifier",
  "@vela/api"
];

function runInitialBuild() {
  const args = packages.flatMap((name) => ["--filter", name]).concat("build");
  const result = spawnSync("pnpm", args, {
    cwd: projectRoot,
    stdio: "inherit",
    env: process.env
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const children = [];
let shuttingDown = false;

function spawnChild(command, args) {
  const child = spawn(command, args, {
    cwd: projectRoot,
    stdio: "inherit",
    env: process.env
  });
  children.push(child);
  child.on("exit", (code, signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    for (const other of children) {
      if (other !== child && !other.killed) other.kill("SIGTERM");
    }
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code ?? 1);
  });
}

function stopChildren(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) child.kill(signal);
  }
}

process.on("SIGINT", () => {
  stopChildren("SIGINT");
  process.exit(130);
});
process.on("SIGTERM", () => {
  stopChildren("SIGTERM");
  process.exit(143);
});

runInitialBuild();

for (const name of packages) {
  spawnChild("pnpm", ["--filter", name, "exec", "tsc", "-p", "tsconfig.json", "--watch", "--preserveWatchOutput"]);
}

spawnChild("node", ["--watch", "apps/api/dist/server.js"]);
