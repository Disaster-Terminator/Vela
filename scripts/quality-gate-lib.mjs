import { spawnSync as defaultSpawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const gates = {
  "pre-commit": [
    ["pnpm", ["--filter", "@vela/opencode-runner", "test"]],
    ["pnpm", ["--filter", "@vela/opencode-runner", "build"]]
  ],
  "post-commit": [
    ["pnpm", ["--filter", "@vela/opencode-runner", "test"]],
    ["pnpm", ["run", "opencode:refresh", "--", "--skip-dispose"]]
  ],
  "pre-push": [
    ["pnpm", ["run", "test"]],
    ["pnpm", ["run", "build"]]
  ],
  ci: [
    ["pnpm", ["run", "typecheck"]],
    ["pnpm", ["run", "test"]],
    ["pnpm", ["run", "build"]]
  ]
};

export function runQualityGate(gateName, options = {}) {
  const {
    quiet = false,
    spawnSync = defaultSpawnSync,
    log = console.log,
    error = console.error,
    env = process.env,
    cwd = projectRoot
  } = options;

  const checks = gates[gateName];
  if (!checks) {
    error(`Usage: node scripts/quality-gate.mjs <${Object.keys(gates).join("|")}> [--quiet]`);
    return { status: 2 };
  }

  if (env.VELA_SKIP_QUALITY_GATES === "1") {
    log(`[quality-gate] ${gateName}: skipped because VELA_SKIP_QUALITY_GATES=1`);
    return { status: 0 };
  }

  if (quiet) {
    log(`[quality-gate] ${gateName}: running ${checks.length} checks`);
  }

  for (const [command, args] of checks) {
    const label = `${command} ${args.join(" ")}`;
    if (!quiet) {
      log(`[quality-gate] ${gateName}: ${label}`);
    }

    const result = spawnSync(command, args, {
      cwd,
      env,
      shell: false,
      stdio: quiet ? "pipe" : "inherit",
      encoding: quiet ? "utf8" : undefined
    });
    const status = result.status ?? (result.error ? 1 : 0);
    if (status !== 0) {
      error(`[quality-gate] ${gateName}: failed ${label}`);
      printCapturedOutput(result, error);
      return { status };
    }

    if (quiet) {
      log(`[quality-gate] ${gateName}: ok ${label}`);
    }
  }

  return { status: 0 };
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
