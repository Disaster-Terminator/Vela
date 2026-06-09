import { spawnSync as defaultSpawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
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
  ],
  "ci:typecheck": [["pnpm", ["run", "typecheck"]]],
  "ci:test": [["pnpm", ["run", "test"]]],
  "ci:build": [["pnpm", ["run", "build"]]]
};

export function runQualityGate(gateName, options = {}) {
  const {
    quiet = false,
    spawnSync = defaultSpawnSync,
    log = console.log,
    error = console.error,
    env = process.env,
    cwd = projectRoot,
    artifactDir = env.VELA_QUALITY_GATE_ARTIFACT_DIR,
    outputTailLines = Number.parseInt(env.VELA_QUALITY_GATE_TAIL_LINES ?? "120", 10)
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
      printCapturedOutput(result, error, {
        artifactDir,
        label,
        gateName,
        outputTailLines: Number.isFinite(outputTailLines) && outputTailLines > 0 ? outputTailLines : 120
      });
      return { status };
    }

    if (quiet) {
      log(`[quality-gate] ${gateName}: ok ${label}`);
    }
  }

  return { status: 0 };
}

function printCapturedOutput(result, error, options = {}) {
  if (result.error) {
    error(String(result.error.stack ?? result.error.message ?? result.error));
  }
  const stdout = typeof result.stdout === "string" ? result.stdout.trimEnd() : "";
  const stderr = typeof result.stderr === "string" ? result.stderr.trimEnd() : "";
  const fullOutput = [stdout && `# stdout\n${stdout}`, stderr && `# stderr\n${stderr}`].filter(Boolean).join("\n\n");
  if (!fullOutput) return;

  const artifactPath = writeCapturedOutput(fullOutput, options);
  if (artifactPath) {
    error(`[quality-gate] ${options.gateName}: full log: ${artifactPath}`);
  }

  const limit = options.outputTailLines ?? 120;
  printTail("stdout", stdout, limit, options, error);
  printTail("stderr", stderr, limit, options, error);
}

function writeCapturedOutput(fullOutput, options) {
  if (!options.artifactDir) return undefined;
  try {
    mkdirSync(options.artifactDir, { recursive: true });
    const file = `${sanitizeLogName(options.gateName)}-${sanitizeLogName(options.label)}.log`;
    const artifactPath = resolve(options.artifactDir, file);
    writeFileSync(artifactPath, `${fullOutput}\n`);
    return artifactPath;
  } catch {
    return undefined;
  }
}

function sanitizeLogName(value) {
  return String(value ?? "quality-gate")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120) || "quality-gate";
}

function printTail(streamName, text, limit, options, error) {
  if (!text) return;
  const lines = text.split(/\r?\n/);
  const tail = lines.length > limit ? lines.slice(-limit) : lines;
  if (lines.length > tail.length) {
    error(`[quality-gate] ${options.gateName}: ${streamName} last ${tail.length} of ${lines.length} lines`);
  } else {
    error(`[quality-gate] ${options.gateName}: ${streamName}`);
  }
  error(tail.join("\n"));
}
