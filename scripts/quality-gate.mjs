#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const gates = {
  "pre-commit": [
    ["pnpm", ["--filter", "@vela/opencode-runner", "test"]],
    ["pnpm", ["--filter", "@vela/opencode-runner", "build"]]
  ],
  "post-commit": [
    ["pnpm", ["--filter", "@vela/opencode-runner", "test"]]
  ],
  "pre-push": [
    ["pnpm", ["run", "test"]],
    ["pnpm", ["run", "build"]]
  ],
  ci: [
    ["pnpm", ["run", "test"]],
    ["pnpm", ["run", "build"]]
  ]
};

const gateName = process.argv[2];
if (!gateName || !Object.prototype.hasOwnProperty.call(gates, gateName)) {
  console.error(`Usage: node scripts/quality-gate.mjs <${Object.keys(gates).join("|")}>`);
  process.exit(2);
}

if (process.env.VELA_SKIP_QUALITY_GATES === "1") {
  console.log(`[quality-gate] ${gateName}: skipped because VELA_SKIP_QUALITY_GATES=1`);
  process.exit(0);
}

console.log(`[quality-gate] ${gateName}: root typecheck is excluded until Vela-8u8 fixes vendored OpenCode typecheck.`);

for (const [command, args] of gates[gateName]) {
  console.log(`[quality-gate] ${gateName}: ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, {
    cwd: projectRoot,
    env: process.env,
    shell: false,
    stdio: "inherit"
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}
