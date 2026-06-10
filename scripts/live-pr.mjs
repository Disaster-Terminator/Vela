#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadLocalDevEnv } from "./dev-runtime.mjs";
import {
  DEFAULT_VELA_LIVE_RUN_ROOT,
  DEFAULT_VELA_OPENCODE_PROFILE_ROOT,
  DEFAULT_VELA_TASK_ARTIFACT_ROOT
} from "./vela-paths.mjs";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const scriptPath = fileURLToPath(import.meta.url);

export function parseLivePrArgs(argv = []) {
  const tokens = [...argv];
  const command = tokens[0] && !tokens[0].startsWith("-") ? tokens.shift() : "status";
  const valueAfter = (flag) => {
    const index = tokens.indexOf(flag);
    return index >= 0 ? tokens[index + 1] : undefined;
  };
  return {
    command,
    runId: valueAfter("--run-id") ?? (command !== "start" ? tokens.find((item) => !item.startsWith("-")) : undefined),
    sha: valueAfter("--sha"),
    repo: valueAfter("--repo"),
    headless: tokens.includes("--headless"),
    headed: tokens.includes("--headed"),
    noInstall: tokens.includes("--no-install"),
    foreground: tokens.includes("--foreground"),
    keep: valueAfter("--keep"),
    help: tokens.includes("--help") || tokens.includes("-h")
  };
}

export function buildLivePrRunConfig({ projectRoot: root = projectRoot, args, ports, now = new Date().toISOString(), env = process.env }) {
  const sha = args.sha ?? "HEAD";
  const shortSha = sha.slice(0, 12).replace(/[^a-zA-Z0-9._-]/g, "");
  const runId = args.runId ?? `live-pr-${now.replace(/[-:.TZ]/g, "").slice(0, 14)}-${shortSha || "head"}`;
  const runDir = resolve(root, DEFAULT_VELA_LIVE_RUN_ROOT, runId);
  const repoDir = resolve(runDir, "repo");
  const runtimeDir = resolve(runDir, "runtime");
  const profileRoot = resolve(runDir, "opencode-profile");
  const evidenceDir = resolve(runDir, "evidence");
  const playwrightOutputDir = resolve(runDir, "playwright-results");
  const playwrightReportDir = resolve(runDir, "playwright-report");
  const mode = args.headless ? "headless" : "headed";
  const apiBaseUrl = `http://127.0.0.1:${ports.api}`;
  const webBaseUrl = `http://127.0.0.1:${ports.web}`;
  const shellBaseUrl = `http://127.0.0.1:${ports.shell}`;
  const opencodeServerUrl = `http://127.0.0.1:${ports.opencode}`;
  const sandboxRepoPath = args.repo ? resolve(root, args.repo) : undefined;
  const playwrightArgs = [mode === "headless" ? "acceptance:live-pr:fixed:headless" : "acceptance:live-pr:fixed"];
  const preflightArgs = [
    "--filter",
    "@vela/core",
    "--filter",
    "@vela/opencode-runner",
    "--filter",
    "@vela/pr",
    "--filter",
    "@vela/repo-runner",
    "--filter",
    "@vela/storage",
    "--filter",
    "@vela/verifier",
    "--filter",
    "@vela/api",
    "--filter",
    "@vela/web",
    "--filter",
    "@vela/opencode-shell",
    "build"
  ];
  const steps = [
    ...(args.noInstall ? [] : [["pnpm", ["install", "--frozen-lockfile", "--prefer-offline"]]]),
    ["pnpm", preflightArgs],
    ["pnpm", ["run", ...playwrightArgs]]
  ];

  return {
    schemaVersion: 1,
    runId,
    sha,
    mode,
    executionMode: args.foreground ? "foreground" : "detached",
    startedAt: now,
    paths: {
      runDir,
      repoDir,
      runtimeDir,
      profileRoot,
      evidenceDir,
      reportDir: playwrightReportDir,
      logPath: resolve(runDir, "live-pr.log"),
      statusPath: resolve(runDir, "status.json")
    },
    ports,
    env: {
      CI: "1",
      VELA_E2E: "1",
      VELA_FIXED_RUNTIME: "1",
      VELA_API_PORT: ports.api,
      VELA_WEB_PORT: ports.web,
      VELA_OPENCODE_APP_PORT: ports.shell,
      VELA_OPENCODE_SERVER_URL: opencodeServerUrl,
      VELA_OPENCODE_PORT_ATTEMPTS: "1",
      VELA_WEB_BASE_URL: webBaseUrl,
      VELA_API_URL: apiBaseUrl,
      VELA_API_PUBLIC_URL: apiBaseUrl,
      VELA_API_BASE_URL: apiBaseUrl,
      VELA_OPENCODE_SHELL_URL: shellBaseUrl,
      VELA_DATABASE_PATH: resolve(runtimeDir, "vela-api.db"),
      VELA_ACTIVE_DATABASE_PATH: resolve(runtimeDir, "vela-api.db"),
      VELA_RUNTIME_ROOT: runtimeDir,
      VELA_EVIDENCE_DIR: evidenceDir,
      VELA_PLAYWRIGHT_OUTPUT_DIR: playwrightOutputDir,
      VELA_PLAYWRIGHT_REPORT_DIR: playwrightReportDir,
      VELA_LIVE_RUN_ROOT: runDir,
      VELA_OPENCODE_PROFILE_ROOT: profileRoot,
      VELA_WORKTREE_REFRESH_BASE: "0",
      VELA_E2E_TASK_TIMEOUT_MS: nonEmptyString(env.VELA_E2E_TASK_TIMEOUT_MS) ?? "2700000",
      ...pickOpenCodeRuntimeEnv(env),
      ...(sandboxRepoPath ? { VELA_SANDBOX_REPO_PATH: sandboxRepoPath } : {}),
      VELA_WORKTREE_ROOT: resolve(runDir, "worktrees"),
      VELA_TASK_ARTIFACT_ROOT: DEFAULT_VELA_TASK_ARTIFACT_ROOT
    },
    install: !args.noInstall,
    preflightArgs,
    playwrightArgs,
    steps
  };
}

async function start(args) {
  const liveEnv = loadLivePrStartEnv(projectRoot, process.env);
  pruneLiveRuns({
    projectRoot,
    keep: liveRunRetainCount(liveEnv)
  });
  const sha = resolveGitSha(args.sha ?? "HEAD");
  const repo = args.repo ?? liveEnv.VELA_SANDBOX_REPO_PATH ?? defaultSandboxRepoPath();
  if (!repo) {
    throw new Error("Missing sandbox repo. Pass --repo <path> or set VELA_SANDBOX_REPO_PATH.");
  }
  const ports = await allocatePorts(4);
  const config = buildLivePrRunConfig({
    projectRoot,
    args: { ...args, sha, repo },
    ports: {
      api: ports[0],
      web: ports[1],
      shell: ports[2],
      opencode: ports[3]
    },
    env: liveEnv
  });
  mkdirSync(config.paths.runDir, { recursive: true });
  writeStatus({ ...config, status: "preparing" });

  if (!existsSync(config.paths.repoDir)) {
    const result = spawnSync("git", ["worktree", "add", "--detach", config.paths.repoDir, sha], {
      cwd: projectRoot,
      encoding: "utf8"
    });
    if (result.status !== 0) {
      writeStatus({ ...readStatus(config.runId), status: "failed", completedAt: new Date().toISOString(), error: result.stderr || result.stdout });
      throw new Error(result.stderr || result.stdout || "git worktree add failed");
    }
  }
  if (args.noInstall && !isLiveNoInstallReady(config.paths.repoDir)) {
    const message =
      `--no-install requires dependencies in the isolated live repo: ${config.paths.repoDir}. ` +
      "Run `pnpm run live` without `-- --no-install`, or run `pnpm install --frozen-lockfile --prefer-offline` inside that repo first.";
    writeStatus({
      ...readStatus(config.runId),
      status: "failed",
      liveResult: { error: message },
      completedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
    throw new Error(message);
  }
  copyOpenCodeProfileConfig({
    projectRoot,
    sourceProfileRoot: liveEnv.VELA_OPENCODE_PROFILE_ROOT,
    targetProfileRoot: config.paths.profileRoot
  });
  try {
    const modelPin = validateLiveOpenCodeProfileModel({
      profileRoot: config.paths.profileRoot,
      env: config.env
    });
    config.opencode = {
      ...(config.opencode ?? {}),
      effectiveModel: modelPin.model,
      modelSource: modelPin.source
    };
    writeStatus({ ...readStatus(config.runId), opencode: config.opencode, updatedAt: new Date().toISOString() });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    writeStatus({
      ...readStatus(config.runId),
      status: "failed",
      liveResult: { error: message },
      completedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
    throw error;
  }

  if (args.foreground) {
    printStartInfo(config, sha);
    run({ runId: config.runId });
    return;
  }

  const fd = openSync(config.paths.logPath, "a");
  const child = spawn(process.execPath, [scriptPath, "run", "--run-id", config.runId], {
    cwd: projectRoot,
    detached: true,
    stdio: ["ignore", fd, fd],
    env: buildLivePrStepEnv(liveEnv)
  });
  child.unref();
  closeSync(fd);

  writeStatus({ ...readStatus(config.runId), status: "running", runnerPid: child.pid, updatedAt: new Date().toISOString() });
  printStartInfo(config, sha);
}

function printStartInfo(config, sha) {
  console.log(`live PR run started: ${config.runId}`);
  console.log(`sha: ${sha}`);
  console.log(`mode: ${config.mode}`);
  console.log(
    config.executionMode === "foreground"
      ? config.mode === "headed"
        ? "frontend: foreground headed Playwright acceptance"
        : "frontend: foreground headless acceptance"
      : config.mode === "headed"
        ? "frontend: detached headed Playwright runner; use live:status browserUrl for observation"
        : "frontend: detached headless acceptance run"
  );
  console.log(`status: pnpm run live:status -- ${config.runId}`);
  console.log(`report: ${resolve(config.paths.reportDir, "index.html")}`);
  console.log(`evidence: ${config.paths.evidenceDir}`);
  console.log(`stop: pnpm run live:stop -- ${config.runId}`);
}

export function loadLivePrStartEnv(root = projectRoot, env = process.env) {
  return loadLocalDevEnv(root, env);
}

function pickOpenCodeRuntimeEnv(env) {
  return Object.fromEntries(
    ["VELA_OPENCODE_MODEL", "VELA_OPENCODE_AGENT"]
      .map((key) => [key, env[key]])
      .filter(([, value]) => typeof value === "string" && value.trim().length > 0)
  );
}

export function buildLivePrStepEnv(env) {
  const next = { ...env };
  delete next.NO_COLOR;
  delete next.FORCE_COLOR;
  return next;
}

export function isLiveNoInstallReady(repoDir) {
  return existsSync(resolve(repoDir, "node_modules/.modules.yaml"));
}

export function copyOpenCodeProfileConfig({ projectRoot: root = projectRoot, sourceProfileRoot, targetProfileRoot }) {
  const sourceRoot = sourceProfileRoot ? resolve(root, sourceProfileRoot) : resolve(root, DEFAULT_VELA_OPENCODE_PROFILE_ROOT);
  const sourceConfigDir = resolve(sourceRoot, "xdg/config/opencode");
  const targetConfigDir = resolve(targetProfileRoot, "xdg/config/opencode");
  if (!existsSync(sourceConfigDir)) return false;
  mkdirSync(targetConfigDir, { recursive: true });
  cpSync(sourceConfigDir, targetConfigDir, { recursive: true, force: true, errorOnExist: false });
  return true;
}

export function validateLiveOpenCodeProfileModel({ profileRoot, env = process.env }) {
  const configPath = resolve(profileRoot, "xdg/config/opencode/opencode.json");
  if (!existsSync(configPath)) {
    throw new Error(`live OpenCode profile 缺少配置文件: ${configPath}`);
  }
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  const envModel = nonEmptyString(env.VELA_OPENCODE_MODEL);
  const profileModel = nonEmptyString(config.model);
  const model = envModel ?? profileModel;
  if (!model) {
    throw new Error("live OpenCode 模型未固定：请在 .opencode/vela/xdg/config/opencode/opencode.json 设置 model，或显式设置 VELA_OPENCODE_MODEL。");
  }
  const ref = parseOpenCodeModelRef(model);
  const provider = isRecord(config.provider) ? config.provider[ref.providerID] : undefined;
  if (!isRecord(provider)) {
    throw new Error(`live OpenCode 模型 provider 未导入隔离 profile: ${ref.providerID}`);
  }
  const models = isRecord(provider.models) ? provider.models : {};
  if (!isRecord(models[ref.modelID])) {
    throw new Error(`live OpenCode 模型未写入 provider model map: ${ref.providerID}/${ref.modelID}`);
  }
  return {
    model,
    source: envModel ? "env" : "profile"
  };
}

function parseOpenCodeModelRef(value) {
  const slash = value.indexOf("/");
  if (slash <= 0 || slash >= value.length - 1) {
    throw new Error(`Invalid OpenCode model reference: ${value}`);
  }
  return {
    providerID: value.slice(0, slash),
    modelID: value.slice(slash + 1)
  };
}

function isRecord(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function nonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function run(args) {
  const status = readStatus(requiredRunId(args));
  writeStatus({ ...status, status: "running", runnerPid: process.pid, updatedAt: new Date().toISOString() });
  appendLog(status, `[live-pr] run ${status.runId} sha=${status.sha} mode=${status.mode}`);

  const env = buildLivePrStepEnv({ ...process.env, ...status.env });
  const steps = status.steps ?? [
    ...(status.install ? [["pnpm", ["install", "--frozen-lockfile", "--prefer-offline"]]] : []),
    ...(status.preflightArgs ? [["pnpm", status.preflightArgs]] : []),
    ["pnpm", ["run", ...status.playwrightArgs]]
  ];

  for (const [command, commandArgs] of steps) {
    appendLog(status, `[live-pr] ${command} ${commandArgs.join(" ")}`);
    const result = spawnSync(command, commandArgs, {
      cwd: status.paths.repoDir,
      env,
      stdio: "inherit"
    });
    if (result.status !== 0) {
      const current = readStatus(status.runId);
      const liveResult = current.liveResult && typeof current.liveResult === "object" ? current.liveResult : {};
      writeStatus({
        ...current,
        status: "failed",
        exitCode: result.status ?? 1,
        liveResult: {
          ...liveResult,
          error: `${command} ${commandArgs.join(" ")} failed with exit code ${result.status ?? 1}`,
          failedStep: { command, args: commandArgs }
        },
        completedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
      process.exit(result.status ?? 1);
    }
  }

  writeStatus({
    ...readStatus(status.runId),
    status: "passed",
    exitCode: 0,
    completedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  });
}

function status(args) {
  const runId = args.runId;
  if (!runId) {
    const runs = listRuns();
    if (runs.length === 0) {
      console.log("no live PR runs");
      return;
    }
    for (const run of runs.slice(0, 10)) {
      console.log(`${run.runId}\t${run.status}\t${run.sha?.slice(0, 12) ?? ""}\t${run.startedAt ?? ""}`);
    }
    return;
  }
  const current = refreshLiveRunStatus(readStatus(runId));
  if (current.__refreshed) {
    const { __refreshed, ...next } = current;
    writeStatus(next);
    console.log(JSON.stringify(summarizeStatus(next), null, 2));
    return;
  }
  console.log(JSON.stringify(summarizeStatus(current), null, 2));
}

function logs(args) {
  const current = readStatus(requiredRunId(args));
  if (!existsSync(current.paths.logPath)) {
    console.log(`log not found: ${current.paths.logPath}`);
    return;
  }
  process.stdout.write(readFileSync(current.paths.logPath, "utf8"));
}

function stop(args) {
  const current = readStatus(requiredRunId(args));
  if (current.runnerPid) {
    try {
      process.kill(-current.runnerPid, "SIGTERM");
    } catch {
      try {
        process.kill(current.runnerPid, "SIGTERM");
      } catch {
        // already stopped
      }
    }
  }
  spawnSync(process.execPath, ["scripts/dev-runtime.mjs", "--stop"], {
    cwd: current.paths.repoDir,
    stdio: "ignore",
    env: { ...process.env, ...current.env }
  });
  writeStatus({ ...current, status: "stopped", completedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  console.log(`stopped ${current.runId}`);
}

async function allocatePorts(count) {
  const ports = [];
  for (let index = 0; index < count; index += 1) {
    ports.push(await allocatePort());
  }
  return ports;
}

async function allocatePort() {
  return await new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? String(address.port) : "";
      server.close(() => resolvePort(port));
    });
  });
}

function resolveGitSha(ref) {
  const result = spawnSync("git", ["rev-parse", ref], { cwd: projectRoot, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || `git rev-parse ${ref} failed`);
  }
  return result.stdout.trim();
}

function runDirFor(runId) {
  return resolve(projectRoot, DEFAULT_VELA_LIVE_RUN_ROOT, runId);
}

function statusPathFor(runId) {
  return resolve(runDirFor(runId), "status.json");
}

function writeStatus(value) {
  mkdirSync(value.paths.runDir, { recursive: true });
  writeFileSync(value.paths.statusPath, `${JSON.stringify(value, null, 2)}\n`);
}

function readStatus(runId) {
  const path = statusPathFor(runId);
  if (!existsSync(path)) {
    throw new Error(`live PR run not found: ${runId}`);
  }
  return JSON.parse(readFileSync(path, "utf8"));
}

function listRuns() {
  return listRunsForRoot(projectRoot);
}

function listRunsForRoot(root = projectRoot) {
  const liveRoot = resolve(root, DEFAULT_VELA_LIVE_RUN_ROOT);
  if (!existsSync(liveRoot)) return [];
  return readdirSync(liveRoot)
    .filter((entry) => existsSync(resolve(liveRoot, entry, "status.json")))
    .map((entry) => readStatusForRoot(root, entry))
    .sort(compareRunsNewestFirst);
}

function compareRunsNewestFirst(a, b) {
  return String(b.startedAt ?? "").localeCompare(String(a.startedAt ?? ""));
}

export function pruneLiveRuns({ projectRoot: root = projectRoot, keep = 3, runGit = runGitCommand } = {}) {
  const retain = Math.max(0, Number.isFinite(Number(keep)) ? Number(keep) : 3);
  const runs = listRunsForRoot(root);
  const terminalRuns = runs.filter((run) => isTerminalLiveRunStatus(run.status));
  const terminalKeep = new Set(terminalRuns.slice(0, retain).map((run) => run.runId));
  const activeRuns = runs.filter((run) => !isTerminalLiveRunStatus(run.status));
  const removable = terminalRuns.filter((run) => !terminalKeep.has(run.runId));
  const removed = [];

  for (const run of removable) {
    if (run.paths?.repoDir && existsSync(run.paths.repoDir)) {
      try {
        runGit(["worktree", "remove", "--force", run.paths.repoDir], { cwd: root });
      } catch {
        // The run directory is disposable; stale git metadata is pruned below.
      }
    }
    if (run.paths?.runDir) {
      rmSync(run.paths.runDir, { recursive: true, force: true });
    }
    removed.push(run);
  }

  runGit(["worktree", "prune"], { cwd: root });

  return {
    removed,
    kept: [...activeRuns, ...terminalRuns.filter((run) => terminalKeep.has(run.runId))].sort(compareRunsNewestFirst)
  };
}

function isTerminalLiveRunStatus(status) {
  return ["failed", "passed", "stopped"].includes(status);
}

function liveRunRetainCount(env) {
  const parsed = Number.parseInt(env.VELA_LIVE_RUN_RETAIN_COUNT ?? "3", 10);
  return Math.max(0, Number.isFinite(parsed) ? parsed : 3);
}

function runGitCommand(args, options = {}) {
  const result = spawnSync("git", args, {
    cwd: options.cwd ?? projectRoot,
    encoding: "utf8"
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || `git ${args.join(" ")} failed`);
  }
  return { stdout: result.stdout };
}

function prune(args) {
  const result = pruneLiveRuns({
    projectRoot,
    keep: args.keep ?? liveRunRetainCount(process.env)
  });
  console.log(`pruned ${result.removed.length} live PR run(s); kept ${result.kept.length}`);
  for (const run of result.removed) console.log(`removed ${run.runId}`);
}

function readStatusForRoot(root, runId) {
  const path = resolve(root, DEFAULT_VELA_LIVE_RUN_ROOT, runId, "status.json");
  return JSON.parse(readFileSync(path, "utf8"));
}

export function refreshLiveRunStatus(value, deps = {}) {
  if (value.status !== "running" || !value.runnerPid) return value;
  if (isProcessAlive(value.runnerPid, deps)) return value;
  const now = deps.now?.() ?? new Date().toISOString();
  const liveResult = value.liveResult && typeof value.liveResult === "object" ? value.liveResult : {};
  return {
    ...value,
    __refreshed: true,
    status: "failed",
    exitCode: value.exitCode ?? 130,
    completedAt: value.completedAt ?? now,
    updatedAt: now,
    liveResult: {
      ...liveResult,
      error:
        liveResult.error ??
        `Live runner process ${value.runnerPid} is no longer running before updating status. The run was interrupted.`
    }
  };
}

function isProcessAlive(pid, deps = {}) {
  const kill = deps.kill ?? process.kill;
  try {
    kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code !== "ESRCH";
  }
}

export function summarizeStatus(value) {
  const liveResult = value.liveResult ?? {};
  return {
    runId: value.runId,
    status: value.status,
    sha: value.sha,
    mode: value.mode,
    startedAt: value.startedAt,
    completedAt: value.completedAt,
    exitCode: value.exitCode,
    runnerPid: value.runnerPid,
    urls: {
      web: value.env.VELA_WEB_BASE_URL,
      api: value.env.VELA_API_BASE_URL,
      shell: value.env.VELA_OPENCODE_SHELL_URL
    },
    runtime: {
      mode: value.env.VELA_FIXED_RUNTIME === "1" ? "fixed" : "dev",
      execution: value.executionMode ?? "detached",
      database: value.env.VELA_ACTIVE_DATABASE_PATH ?? value.env.VELA_DATABASE_PATH,
      opencodeProfile: value.env.VELA_OPENCODE_PROFILE_ROOT,
      effectiveModel: value.opencode?.effectiveModel ?? value.env.VELA_OPENCODE_MODEL ?? null,
      agent: value.env.VELA_OPENCODE_AGENT ?? null
    },
    acceptance: {
      taskId: liveResult.taskId ?? null,
      stage: liveResult.stage ?? null,
      prUrl: liveResult.prUrl ?? null,
      browserUrl: liveResult.browserUrl ?? null,
      opencodeSession: liveResult.opencodeSession ?? null,
      evidenceTimeline: liveResult.evidenceTimelinePath ?? null,
      error: liveResult.error ?? null
    },
    paths: {
      repo: value.paths.repoDir,
      evidence: value.paths.evidenceDir,
      report: value.paths.reportDir ? resolve(value.paths.reportDir, "index.html") : undefined,
      log: value.paths.logPath
    }
  };
}

function appendLog(status, line) {
  mkdirSync(status.paths.runDir, { recursive: true });
  writeFileSync(status.paths.logPath, `${line}\n`, { flag: "a" });
}

function requiredRunId(args) {
  if (!args.runId) throw new Error(`run id is required. Try: node scripts/live-pr.mjs ${basename(args.command ?? "status")} <runId>`);
  return args.runId;
}

function printHelp() {
  console.log(`Usage:
  pnpm run live
  pnpm run live:headless
  pnpm run live:detached
  pnpm run live:detached:headless
  pnpm run live:status -- <runId>
  pnpm run live:stop -- <runId>

  node scripts/live-pr.mjs start [--foreground] [--sha HEAD] [--run-id id] [--repo /path/to/sandbox] [--headless] [--no-install]
  node scripts/live-pr.mjs status [runId]
  node scripts/live-pr.mjs logs <runId>
  node scripts/live-pr.mjs stop <runId>
  node scripts/live-pr.mjs prune [--keep 3]`);
}

function defaultSandboxRepoPath() {
  const candidate = resolve(projectRoot, "../conduit-realworld-example-app");
  return existsSync(candidate) ? candidate : undefined;
}

async function main(argv) {
  const args = parseLivePrArgs(argv);
  if (args.command === "--help" || args.command === "help" || args.help) return printHelp();
  if (args.command === "start") return start(args);
  if (args.command === "run") return run(args);
  if (args.command === "status") return status(args);
  if (args.command === "logs") return logs(args);
  if (args.command === "stop") return stop(args);
  if (args.command === "prune") return prune(args);
  throw new Error(`unknown command: ${args.command}`);
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
