#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_VELA_OPENCODE_PROFILE_ROOT,
  DEFAULT_VELA_RUNTIME_ROOT,
  DEFAULT_VELA_TASK_ARTIFACT_ROOT,
  DEFAULT_VELA_TASK_WORKTREE_ROOT
} from "./vela-paths.mjs";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const pinnedOpenCodeVersion = "1.15.11";

/**
 * @typedef {{
 *   help?: boolean;
 *   stop?: boolean;
 *   repo?: string;
 *   worktrees?: string;
 *   opencode?: string;
 *   port?: string;
 *   web?: boolean;
 *   webPort?: string;
 *   opencodeApp?: string;
 *   opencodeAppPort?: string;
 *   opencodeShellChrome?: boolean;
 *   fixed?: boolean;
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
    stop: tokens.includes("--stop"),
    repo: valueAfter("--repo"),
    worktrees: valueAfter("--worktrees"),
    opencode: valueAfter("--opencode"),
    port: valueAfter("--port"),
    web: tokens.includes("--web"),
    webPort: valueAfter("--web-port"),
    opencodeApp: valueAfter("--opencode-app"),
    opencodeAppPort: valueAfter("--opencode-app-port"),
    opencodeShellChrome: tokens.includes("--opencode-shell-chrome"),
    fixed: tokens.includes("--fixed"),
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
  const cloudMode = env.VELA_RUNTIME_MODE?.trim() === "cloud-single-tenant";
  const repoPath = resolvePath(runtimeArgs.repo ?? env.VELA_SANDBOX_REPO_PATH, root);
  if (!repoPath) {
    throw new Error("Missing sandbox repo. Pass --repo <path> or set VELA_SANDBOX_REPO_PATH.");
  }
  if (!existsSync(repoPath)) {
    throw new Error(`Sandbox repo does not exist: ${repoPath}`);
  }
  const apiPort = runtimeArgs.port ?? env.VELA_API_PORT ?? "8787";
  const exposeOpenCodeShell = shouldExposeOpenCodeApp(runtimeArgs, env);
  const velaRuntimeRoot = resolvePath(env.VELA_RUNTIME_ROOT ?? DEFAULT_VELA_RUNTIME_ROOT, root);
  const worktreeRoot = resolvePath(runtimeArgs.worktrees ?? env.VELA_WORKTREE_ROOT ?? DEFAULT_VELA_TASK_WORKTREE_ROOT, root);
  const taskArtifactRoot = resolvePath(env.VELA_TASK_ARTIFACT_ROOT ?? DEFAULT_VELA_TASK_ARTIFACT_ROOT, root);
  const opencodeProfileRoot = resolvePath(env.VELA_OPENCODE_PROFILE_ROOT ?? DEFAULT_VELA_OPENCODE_PROFILE_ROOT, root);
  ensureRuntimeDirectories({
    runtimeRoot: velaRuntimeRoot,
    databasePath: resolvePath(runtimeArgs.db ?? env.VELA_DATABASE_PATH ?? `${velaRuntimeRoot}/dev-${apiPort}.db`, root),
    worktreeRoot,
    taskArtifactRoot,
    opencodeProfileRoot
  });
  const worktreeLayout = env.VELA_WORKTREE_LAYOUT;
  const ghConfigDir = githubCliConfigDirForRuntime(env);
  const databasePath = resolvePath(runtimeArgs.db ?? env.VELA_DATABASE_PATH ?? `${velaRuntimeRoot}/dev-${apiPort}.db`, root);

  return buildVelaOpenCodeProfileEnv({
    ...env,
    ...(ghConfigDir ? { GH_CONFIG_DIR: ghConfigDir } : {}),
    VELA_PROJECT_ROOT: env.VELA_PROJECT_ROOT ?? root,
    ...(env.VELA_RUNTIME_MODE ? { VELA_RUNTIME_MODE: env.VELA_RUNTIME_MODE } : {}),
    VELA_REQUIRE_RUNTIME: "1",
    VELA_RUNTIME_ROOT: velaRuntimeRoot,
    VELA_DATABASE_PATH: databasePath,
    VELA_ACTIVE_DATABASE_PATH: databasePath,
    VELA_SANDBOX_REPO_PATH: repoPath,
    VELA_WORKTREE_ROOT: worktreeRoot,
    VELA_TASK_ARTIFACT_ROOT: taskArtifactRoot,
    VELA_OPENCODE_PROFILE_ROOT: opencodeProfileRoot,
    ...(worktreeLayout ? { VELA_WORKTREE_LAYOUT: worktreeLayout } : {}),
    ...(runtimeArgs.opencode || env.VELA_OPENCODE_SERVER_URL || !cloudMode
      ? { VELA_OPENCODE_SERVER_URL: runtimeArgs.opencode ?? env.VELA_OPENCODE_SERVER_URL ?? "http://127.0.0.1:4096" }
      : {}),
    ...(exposeOpenCodeShell ? { VELA_EXPOSE_OPENCODE_SHELL: "1" } : {}),
    ...(exposeOpenCodeShell
      ? {
          VELA_OPENCODE_APP_URL:
            env.VELA_OPENCODE_APP_URL ??
            (cloudMode ? env.VELA_OPENCODE_PUBLIC_URL : `http://127.0.0.1:${runtimeArgs.opencodeAppPort ?? env.VELA_OPENCODE_APP_PORT ?? "5174"}`)
        }
      : {}),
    ...(runtimeArgs.opencodeShellChrome === true || launchFlag(env.VELA_OPENCODE_SHELL_CHROME)
      ? { VELA_OPENCODE_SHELL_CHROME: "1" }
      : {}),
    VELA_API_PORT: apiPort,
    ...(env.VELA_API_PUBLIC_URL || !cloudMode ? { VELA_API_PUBLIC_URL: env.VELA_API_PUBLIC_URL ?? `http://127.0.0.1:${apiPort}` } : {}),
    ...(runtimeArgs.prepare || env.VELA_WORKTREE_PREPARE_COMMAND
      ? { VELA_WORKTREE_PREPARE_COMMAND: runtimeArgs.prepare ?? env.VELA_WORKTREE_PREPARE_COMMAND }
      : {}),
    ...(runtimeArgs.agent || env.VELA_OPENCODE_AGENT
      ? { VELA_OPENCODE_AGENT: runtimeArgs.agent ?? env.VELA_OPENCODE_AGENT }
      : {})
  }, root);
}

function ensureRuntimeDirectories(input) {
  mkdirSync(input.runtimeRoot, { recursive: true });
  mkdirSync(dirname(input.databasePath), { recursive: true });
  mkdirSync(input.worktreeRoot, { recursive: true });
  mkdirSync(input.taskArtifactRoot, { recursive: true });
  mkdirSync(input.opencodeProfileRoot, { recursive: true });
}

function githubCliConfigDirForRuntime(env) {
  if (env.GH_CONFIG_DIR?.trim()) return env.GH_CONFIG_DIR.trim();
  if (env.VELA_GITHUB_PR_PROVIDER?.trim() !== "gh" && env.VELA_PR_PROVIDER?.trim() !== "gh") return undefined;
  const home = env.HOME?.trim();
  if (!home) return undefined;
  return `${home.replace(/\/+$/, "")}/.config/gh`;
}

/**
 * @param {Record<string, string | undefined>} [env]
 * @param {string} [root]
 */
export function buildVelaOpenCodeProfileEnv(env = process.env, root = projectRoot) {
  const profileRoot = resolvePath(env.VELA_OPENCODE_PROFILE_ROOT ?? DEFAULT_VELA_OPENCODE_PROFILE_ROOT, root);
  const xdgRoot = resolve(profileRoot, "xdg");
  const xdgConfigHome = resolve(xdgRoot, "config");
  return {
    ...env,
    VELA_OPENCODE_PROFILE_ROOT: profileRoot,
    XDG_CONFIG_HOME: xdgConfigHome,
    XDG_DATA_HOME: resolve(xdgRoot, "data"),
    XDG_STATE_HOME: resolve(xdgRoot, "state"),
    XDG_CACHE_HOME: resolve(xdgRoot, "cache"),
    OPENCODE_CONFIG_DIR: resolve(xdgConfigHome, "opencode"),
    OPENCODE_DISABLE_PROJECT_CONFIG: env.OPENCODE_DISABLE_PROJECT_CONFIG ?? "true",
    OPENCODE_DISABLE_CLAUDE_CODE_PROMPT: env.OPENCODE_DISABLE_CLAUDE_CODE_PROMPT ?? "true",
    OPENCODE_DISABLE_EXTERNAL_SKILLS: env.OPENCODE_DISABLE_EXTERNAL_SKILLS ?? "true",
    OPENCODE_ENABLE_QUESTION_TOOL: env.OPENCODE_ENABLE_QUESTION_TOOL ?? "true",
    // The vela-workflow plugin (see packages/opencode-runner/src/profile-files.ts)
    // calls Vela API when the native post-plan question is answered with
    // "执行计划", so Vela can project the same Pilot session into execution.
    ...(env.VELA_API_URL || env.VELA_API_PUBLIC_URL
      ? {
          VELA_API_URL: env.VELA_API_URL ?? env.VELA_API_PUBLIC_URL,
          VELA_API_PUBLIC_URL: env.VELA_API_PUBLIC_URL ?? env.VELA_API_URL
        }
      : {})
  };
}

/**
 * @param {Record<string, string | undefined>} env
 * @param {string} [root]
 * @param {{ profileFiles?: Array<{ path: string; content: string }> }} [deps]
 */
export async function ensureVelaOpenCodeWorkflowProfile(env = process.env, root = projectRoot, deps = {}) {
  const profileEnv = buildVelaOpenCodeProfileEnv(env, root);
  const files =
    deps.profileFiles ??
    (await import("../packages/opencode-runner/dist/index.js")).buildVelaOpenCodeProfileFiles();
  removeRetiredVelaProfileFiles(profileEnv.OPENCODE_CONFIG_DIR);
  projectDeliverySkills(profileEnv.OPENCODE_CONFIG_DIR, resolveDeliverySkillRoot(profileEnv, root));
  for (const file of files) {
    const target = resolve(profileEnv.OPENCODE_CONFIG_DIR, file.path);
    mkdirSync(dirname(target), { recursive: true });
    const content =
      file.path === "opencode.json"
        ? mergeOpenCodeWorkflowConfig(existsSync(target) ? readFileSync(target, "utf8") : "{}", file.content)
        : file.content;
    writeFileSync(target, content, "utf8");
  }
  return profileEnv;
}

function resolveDeliverySkillRoot(env, root = projectRoot) {
  const configured = env.VELA_DELIVERY_SKILL_ROOT?.trim();
  return configured ? resolvePath(configured, root) : resolve(root, "delivery-skills");
}

function projectDeliverySkills(configDir, deliverySkillRoot) {
  const customSkillDir = resolve(configDir, "skills/vela-custom");
  rmSync(customSkillDir, { force: true, recursive: true });
  if (!deliverySkillRoot || !existsSync(deliverySkillRoot)) return;
  const seen = new Set();
  for (const entry of readdirSync(deliverySkillRoot, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    const slug = uniqueCustomSkillSlug(entry.name.replace(/\.md$/, ""), seen);
    if (!slug) continue;
    seen.add(slug);
    const sourcePath = resolve(deliverySkillRoot, entry.name);
    const content = readFileSync(sourcePath, "utf8");
    const target = resolve(customSkillDir, slug, "SKILL.md");
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, renderCustomSkill(slug, content), "utf8");
  }
}

function renderCustomSkill(slug, content) {
  const body = stripMarkdownFrontmatter(content).trim();
  const title = firstMarkdownHeading(body) ?? slug;
  const descriptionSource = firstNonHeadingParagraph(body) ?? title;
  const description = singleLine(
    `仅当当前任务与这个 Vela 沉淀模式实质相似时使用：${descriptionSource}。不相关任务不要加载。`
  );
  return [
    "---",
    `name: vela-custom-${slug}`,
    `description: "${escapeYamlDoubleQuoted(description)}"`,
    "---",
    "",
    body,
    ""
  ].join("\n");
}

function stripMarkdownFrontmatter(content) {
  const text = String(content ?? "").replace(/^\uFEFF/, "");
  if (!text.startsWith("---\n")) return text;
  const end = text.indexOf("\n---", 4);
  if (end < 0) return text;
  const after = text.slice(end + 4);
  return after.startsWith("\n") ? after.slice(1) : after;
}

function firstMarkdownHeading(content) {
  for (const line of String(content ?? "").split(/\r?\n/)) {
    const match = /^#\s+(.+?)\s*$/.exec(line);
    if (match) return match[1];
  }
  return undefined;
}

function firstNonHeadingParagraph(content) {
  const lines = String(content ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !line.startsWith("#") && !line.startsWith("---"))
    .map((line) => line.replace(/^[-*]\s+/, "").trim())
    .filter((line) => line && !/^(触发条件|适用场景|使用场景|when to use|use when)\s*[：:]?$/i.test(line))
    .filter((line) => !/(以下场景|如下场景|these cases)/.test(line));
  return lines[0];
}

function uniqueCustomSkillSlug(value, seen) {
  const original = String(value ?? "").normalize("NFKC").trim();
  const base = sanitizeCustomSkillSlug(original) || "skill";
  const needsHash = /[^\x00-\x7F]/.test(original) || seen.has(base);
  if (!needsHash) return base;
  const hash = createHash("sha1").update(original).digest("hex").slice(0, 8);
  const candidate = `${base.slice(0, Math.max(1, 80 - hash.length - 1))}-${hash}`;
  if (!seen.has(candidate)) return candidate;
  for (let index = 2; index < 100; index += 1) {
    const next = `${candidate}-${index}`;
    if (!seen.has(next)) return next.slice(0, 90);
  }
  return candidate;
}

function sanitizeCustomSkillSlug(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[\\/]+/g, "-")
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function singleLine(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 280);
}

function escapeYamlDoubleQuoted(value) {
  return String(value ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function mergeOpenCodeWorkflowConfig(existingContent, workflowContent) {
  const existing = parseJsonObject(existingContent);
  const workflow = parseJsonObject(workflowContent);
  const existingPlugins = Array.isArray(existing.plugin)
    ? existing.plugin.filter((item) => typeof item === "string" && !isVelaManagedPluginPath(item))
    : [];
  const workflowPlugins = Array.isArray(workflow.plugin) ? workflow.plugin.filter((item) => typeof item === "string") : [];
  const existingAgents = filterObjectEntries(isPlainObject(existing.agent) ? existing.agent : {}, ([key]) => !isVelaManagedAgentName(key));
  const existingCommands = filterObjectEntries(isPlainObject(existing.command) ? existing.command : {}, ([key]) => !isVelaManagedCommandName(key));
  return `${JSON.stringify({
    ...existing,
    ...workflow,
    provider: existing.provider,
    agent: { ...existingAgents, ...(isPlainObject(workflow.agent) ? workflow.agent : {}) },
    command: { ...existingCommands, ...(isPlainObject(workflow.command) ? workflow.command : {}) },
    plugin: uniqueWorkflowStrings([...existingPlugins, ...workflowPlugins])
  }, null, 2)}\n`;
}

function removeRetiredVelaProfileFiles(configDir) {
  for (const relativePath of [
    "agents/vela-build.md",
    "commands/build-plan.md",
    "skills/vela-task-routing.md",
    "skills/vela-step-discipline.md",
    "skills/vela-pr-draft.md",
    "skills/vela-code-change.md",
    "skills/vela-debugging.md",
    "skills/vela-frontend-change.md",
    "skills/vela-tdd.md",
    "skills/vela-verification.md",
    "opencode"
  ]) {
    const target = resolve(configDir, relativePath);
    if (existsSync(target)) {
      rmSync(target, { force: true, recursive: true });
    }
  }
  const pluginDir = resolve(configDir, "plugins");
  if (!existsSync(pluginDir)) return;
  for (const entry of readdirSync(pluginDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (/^vela-workflow\..+\.mjs$/.test(entry.name)) {
      rmSync(resolve(pluginDir, entry.name), { force: true });
    }
  }
}

function isVelaManagedPluginPath(value) {
  const normalized = value.replace(/\\/g, "/");
  const basename = normalized.split("/").at(-1) ?? normalized;
  return (
    normalized === "vela-workflow.mjs" ||
    normalized.endsWith("/vela-workflow.mjs") ||
    basename.startsWith("vela-workflow.") ||
    normalized.startsWith("superpowers@git+https://github.com/obra/superpowers.git")
  );
}

function isVelaManagedAgentName(value) {
  return value === "plan" || value === "build" || value === "vela-pilot" || value === "vela-plan" || value === "vela-build";
}

function isVelaManagedCommandName(value) {
  return value === "build-plan";
}

function filterObjectEntries(value, predicate) {
  return Object.fromEntries(Object.entries(value).filter(predicate));
}

function parseJsonObject(content) {
  try {
    const parsed = JSON.parse(content);
    return isPlainObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function uniqueWorkflowStrings(values) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

/**
 * @param {string} root
 * @param {Record<string, string | undefined>} [env]
 * @returns {Record<string, string | undefined>}
 */
export function loadLocalDevEnv(root = projectRoot, env = process.env) {
  const envPath = resolve(root, ".env");
  if (!existsSync(envPath)) {
    return { ...env };
  }

  const parsed = {};
  for (const rawLine of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const equals = line.indexOf("=");
    if (equals <= 0) {
      continue;
    }
    const key = line.slice(0, equals).trim();
    const value = unquoteEnvValue(line.slice(equals + 1).trim());
    if (!key || (key !== "VELA_OPENCODE_MODEL" && Object.prototype.hasOwnProperty.call(env, key))) {
      continue;
    }
    parsed[key] = value;
  }
  return { ...env, ...parsed };
}

/**
 * @param {string} value
 */
function unquoteEnvValue(value) {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  return value;
}

/**
 * @param {DevRuntimeArgs} [args]
 * @param {Record<string, string | undefined>} [env]
 */
export function buildWebDevEnv(args, env = process.env) {
  const runtimeArgs = args ?? {};
  const apiPort = runtimeArgs.port ?? env.VELA_API_PORT ?? "8787";
  return {
    ...webSafeEnv(env),
    VELA_API_PROXY_TARGET: `http://127.0.0.1:${apiPort}`,
    ...(runtimeArgs.webPort || env.VELA_WEB_PORT ? { VELA_WEB_PORT: runtimeArgs.webPort ?? env.VELA_WEB_PORT } : {})
  };
}

/**
 * @param {DevRuntimeArgs} [args]
 * @param {Record<string, string | undefined>} [env]
 */
export function buildOpenCodeAppDevEnv(args, env = process.env) {
  const runtimeArgs = args ?? {};
  const serverUrl = new URL(runtimeArgs.opencode ?? env.VELA_OPENCODE_SERVER_URL ?? "http://127.0.0.1:4096");
  const appPort = runtimeArgs.opencodeAppPort ?? env.VELA_OPENCODE_APP_PORT ?? "5174";
  const showOpenCodeChrome =
    runtimeArgs.opencodeShellChrome === true ||
    launchFlag(env.VELA_OPENCODE_SHELL_CHROME) ||
    env.VITE_VELA_SHOW_OPENCODE_CHROME === "true";
  return {
    ...webSafeEnv(env),
    OPENCODE_CHANNEL: env.OPENCODE_CHANNEL ?? "prod",
    VITE_OPENCODE_SERVER_HOST: serverUrl.hostname,
    VITE_OPENCODE_SERVER_PORT: serverUrl.port || (serverUrl.protocol === "https:" ? "443" : "80"),
    VELA_OPENCODE_APP_URL: `http://127.0.0.1:${appPort}`,
    ...(showOpenCodeChrome ? { VITE_VELA_SHOW_OPENCODE_CHROME: "true" } : {})
  };
}

/**
 * @param {DevRuntimeArgs} [args]
 * @param {Record<string, string | undefined>} [env]
 */
export function shouldStartOpenCodeApp(args, env = process.env) {
  const runtimeArgs = args ?? {};
  return Boolean(runtimeArgs.web || runtimeArgs.opencodeApp || runtimeArgs.opencodeAppPort || env.VELA_OPENCODE_APP_PORT);
}

/**
 * @param {DevRuntimeArgs} [args]
 * @param {Record<string, string | undefined>} [env]
 */
export function shouldExposeOpenCodeApp(args, env = process.env) {
  const runtimeArgs = args ?? {};
  return Boolean(
    runtimeArgs.web ||
      runtimeArgs.opencodeApp ||
      runtimeArgs.opencodeAppPort ||
      env.VELA_OPENCODE_APP_URL ||
      env.VELA_OPENCODE_APP_PORT
  );
}

/**
 * @param {string | undefined} startPort
 * @param {{ attempts?: number; isPortAvailable?: (port: number) => Promise<boolean> }} [deps]
 */
export async function findAvailableLoopbackPort(startPort, deps = {}) {
  const start = Number(startPort ?? "8787");
  const attempts = Math.max(1, deps.attempts ?? 10);
  for (let offset = 0; offset < attempts; offset += 1) {
    const port = start + offset;
    if (await (deps.isPortAvailable ?? isLoopbackPortAvailable)(port)) {
      return String(port);
    }
  }
  throw new Error(`No available loopback port found from ${start} after ${attempts} attempts`);
}

/**
 * @param {string | undefined} port
 * @param {{ isPortAvailable?: (port: number) => Promise<boolean>; label?: string }} [deps]
 */
export async function assertLoopbackPortAvailable(port, deps = {}) {
  const numericPort = Number(port ?? "8787");
  if (!Number.isInteger(numericPort) || numericPort <= 0) {
    throw new Error(`Invalid ${deps.label ?? "loopback"} port: ${port ?? ""}`);
  }
  if (await (deps.isPortAvailable ?? isLoopbackPortAvailable)(numericPort)) {
    return String(numericPort);
  }
  throw new Error(
    `${deps.label ?? "Loopback"} port ${numericPort} is already in use. Stop the stale Vela dev runtime instead of silently starting on a different port.`
  );
}

/**
 * @param {string | undefined} port
 * @param {{
 *   root?: string;
 *   label?: string;
 *   isPortAvailable?: (port: number) => Promise<boolean>;
 *   listenerPids?: (port: number) => number[];
 *   isOwnedProcess?: (pid: number, root: string) => boolean;
 *   kill?: (pid: number, signal: NodeJS.Signals) => void;
 *   sleep?: (ms: number) => Promise<void>;
 * }} [deps]
 */
export async function ensureLoopbackPortAvailableForDev(port, deps = {}) {
  const numericPort = Number(port ?? "8787");
  if (!Number.isInteger(numericPort) || numericPort <= 0) {
    throw new Error(`Invalid ${deps.label ?? "loopback"} port: ${port ?? ""}`);
  }
  const isPortAvailable = deps.isPortAvailable ?? isLoopbackPortAvailable;
  if (await isPortAvailable(numericPort)) {
    return { port: String(numericPort), stopped: [] };
  }

  const root = deps.root ?? projectRoot;
  const listenerPids = (deps.listenerPids ?? findLoopbackTcpListenerPids)(numericPort);
  const isOwnedProcess = deps.isOwnedProcess ?? isLikelyVelaDevProcess;
  const ownedPids = listenerPids.filter((pid) => isOwnedProcess(pid, root));
  if (ownedPids.length === 0) {
    throw new Error(
      `${deps.label ?? "Loopback"} port ${numericPort} is already in use by a non-Vela-owned process. Stop or reconfigure that process before starting Vela dev.`
    );
  }

  const stopped = [];
  for (const pid of ownedPids) {
    killRecordedPid(pid, "SIGTERM", deps.kill ?? process.kill);
    stopped.push({ pid, signal: "SIGTERM" });
  }

  const sleepImpl = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await sleepImpl(100);
    if (await isPortAvailable(numericPort)) {
      return { port: String(numericPort), stopped };
    }
  }

  throw new Error(`${deps.label ?? "Loopback"} port ${numericPort} is still in use after stopping Vela-owned process(es).`);
}

/**
 * @param {string} [root]
 */
export function devRuntimeStatePath(root = projectRoot) {
  return resolve(root, ".vela/runtime/dev-runtime.json");
}

/**
 * @param {unknown} state
 * @param {string} [root]
 */
function writeDevRuntimeState(state, root = projectRoot) {
  const statePath = devRuntimeStatePath(root);
  mkdirSync(dirname(statePath), { recursive: true });
  writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
}

/**
 * @param {string} [root]
 */
function readDevRuntimeState(root = projectRoot) {
  const statePath = devRuntimeStatePath(root);
  if (!existsSync(statePath)) {
    return undefined;
  }
  return JSON.parse(readFileSync(statePath, "utf8"));
}

/**
 * @param {string} [root]
 * @param {{ kill?: (pid: number, signal: NodeJS.Signals) => void; isOwnedProcess?: (pid: number, root: string) => boolean }} [deps]
 */
export function stopRecordedDevRuntime(root = projectRoot, deps = {}) {
  const state = readDevRuntimeState(root);
  if (!state) {
    return { stopped: [], skipped: [], missing: true };
  }

  const pids = [
    ...[...(Array.isArray(state.children) ? state.children : [])].reverse().map((child) => child?.pid),
    state.parentPid
  ].filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid);

  const stopped = [];
  const skipped = [];
  const isOwnedProcess = deps.isOwnedProcess ?? isLikelyVelaDevProcess;
  for (const pid of pids) {
    if (!isOwnedProcess(pid, root)) {
      skipped.push({ pid, reason: "not_owned" });
      continue;
    }
    const signal = "SIGTERM";
    try {
      killRecordedPid(pid, signal, deps.kill ?? process.kill);
      stopped.push({ pid, signal });
    } catch {
      // Stale pidfiles are expected after forced restarts; remove the record below.
    }
  }

  rmSync(devRuntimeStatePath(root), { force: true });
  return { stopped, skipped, missing: false };
}

/**
 * Stop the recorded Vela dev runtime and any orphaned Vela-owned listener
 * processes left behind by older launchers or forced exits.
 *
 * @param {string} [root]
 * @param {{ kill?: (pid: number, signal: NodeJS.Signals) => void; isOwnedProcess?: (pid: number, root: string) => boolean; listenerPids?: () => number[] }} [deps]
 */
export function stopVelaDevRuntime(root = projectRoot, deps = {}) {
  const recorded = stopRecordedDevRuntime(root, deps);
  const seen = new Set([
    ...recorded.stopped.map((entry) => entry.pid),
    ...recorded.skipped.map((entry) => entry.pid)
  ]);
  const orphans = stopVelaOwnedListenerProcesses(root, deps, seen);
  return { recorded, orphans };
}

/**
 * @param {string} [root]
 * @param {{ kill?: (pid: number, signal: NodeJS.Signals) => void; isOwnedProcess?: (pid: number, root: string) => boolean; listenerPids?: () => number[] }} [deps]
 * @param {Set<number>} [excludePids]
 */
export function stopVelaOwnedListenerProcesses(root = projectRoot, deps = {}, excludePids = new Set()) {
  const listenerPids = Array.from(new Set((deps.listenerPids ?? (() => findLoopbackTcpListenerPids()))()));
  const isOwnedProcess = deps.isOwnedProcess ?? isLikelyVelaDevProcess;
  const stopped = [];
  const skipped = [];

  for (const pid of listenerPids) {
    if (pid === process.pid || excludePids.has(pid)) {
      continue;
    }
    if (!isOwnedProcess(pid, root)) {
      skipped.push({ pid, reason: "not_owned" });
      continue;
    }
    const signal = "SIGTERM";
    try {
      killRecordedPid(pid, signal, deps.kill ?? process.kill);
      stopped.push({ pid, signal });
    } catch {
      // Listener disappeared while sweeping orphaned development processes.
    }
  }

  return { stopped, skipped };
}

/**
 * @param {number} pid
 * @param {NodeJS.Signals} signal
 * @param {(pid: number, signal: NodeJS.Signals) => void} kill
 */
function killRecordedPid(pid, signal, kill) {
  if (canUseProcessGroups()) {
    try {
      kill(-pid, signal);
      return;
    } catch {
      // Fall back to the direct pid below; the child may not be a process group leader.
    }
  }
  kill(pid, signal);
}

/**
 * @param {DevRuntimeArgs} [args]
 * @param {Record<string, string | undefined>} [env]
 * @param {string} [root]
 */
export function buildOpenCodeAppDevProcess(args, env = process.env, root = projectRoot) {
  const runtimeArgs = args ?? {};
  const appPort = runtimeArgs.opencodeAppPort ?? env.VELA_OPENCODE_APP_PORT ?? "5174";
  const externalRoot = runtimeArgs.opencodeApp ? resolvePath(runtimeArgs.opencodeApp, root) : undefined;
  if (externalRoot) {
    return {
      kind: "external",
      command: "bun",
      args: ["--cwd", resolve(externalRoot, "packages/app"), "dev", "--host", "127.0.0.1", "--port", appPort, "--strictPort"],
      cwd: externalRoot,
      port: appPort
    };
  }

  if (runtimeArgs.fixed) {
    return {
      kind: "vendored",
      command: "pnpm",
      args: [
        "--filter",
        "@vela/opencode-shell",
        "exec",
        "vite",
        "preview",
        "--host",
        "127.0.0.1",
        "--port",
        appPort,
        "--strictPort"
      ],
      cwd: root,
      port: appPort
    };
  }

  return {
    kind: "vendored",
    command: "pnpm",
    args: [
      "--filter",
      "@vela/opencode-shell",
      "exec",
      "vite",
      "--force",
      "--host",
      "127.0.0.1",
      "--port",
      appPort,
      "--strictPort"
    ],
    cwd: root,
    port: appPort
  };
}

export function buildWebDevProcess(args, root = projectRoot) {
  const runtimeArgs = args ?? {};
  const webPort = runtimeArgs.webPort ?? process.env.VELA_WEB_PORT ?? "5173";
  return {
    command: "pnpm",
    args: [
      "--filter",
      "@vela/web",
      "exec",
      "vite",
      ...(runtimeArgs.fixed ? ["preview"] : []),
      "--host",
      "127.0.0.1",
      "--port",
      webPort,
      "--strictPort"
    ],
    cwd: root,
    port: webPort
  };
}

export function buildApiDevProcess(args = {}, root = projectRoot) {
  return {
    command: "pnpm",
    args: ["--filter", "@vela/api", args?.fixed ? "start" : "dev"],
    cwd: root
  };
}

/**
 * @param {Record<string, string | undefined>} env
 * @param {{
 *   fetch?: typeof fetch;
 *   spawn?: typeof spawn;
 *   sleep?: (ms: number) => Promise<void>;
 *   log?: (message: string) => void;
 *   root?: string;
 *   probeTimeoutMs?: number;
 *   listenerPids?: (port: number) => number[];
 *   isOwnedProcess?: (pid: number, root: string) => boolean;
 *   isPortAvailable?: (port: number) => Promise<boolean>;
 *   kill?: (pid: number, signal: NodeJS.Signals) => void;
 *   inspectOpenCodeDataSchema?: (input: { root: string; env: Record<string, string | undefined>; profileRoot?: string }) => Promise<import("./opencode-profile.mjs").OpenCodeDataSchemaReport>;
 * }} [deps]
 */
export async function ensureOpenCodeServer(env, deps = {}) {
  const managedEnv = await ensureVelaOpenCodeWorkflowProfile(env, deps.root ?? projectRoot, { profileFiles: deps.profileFiles });
  const inspectDataSchema = deps.inspectOpenCodeDataSchema ?? (await import("./opencode-profile.mjs")).inspectOpenCodeDataSchema;
  assertOpenCodeDataSchemaCompatible(
    await inspectDataSchema({
      root: deps.root ?? projectRoot,
      env: managedEnv,
      profileRoot: managedEnv.VELA_OPENCODE_PROFILE_ROOT
    })
  );
  const serverUrl = env.VELA_OPENCODE_SERVER_URL ?? "http://127.0.0.1:4096";
  const probeTimeoutMs = deps.probeTimeoutMs ?? 1000;
  const fetchImpl = deps.fetch ?? fetch;
  if (env.VELA_OPENCODE_ATTACH_EXISTING === "1") {
    const readiness = await probeOpenCodeServerReadiness(serverUrl, fetchImpl, probeTimeoutMs);
    if (readiness.reachable) {
      if (!readiness.questionToolAvailable) {
        throw new Error(
          `OpenCode question tool is unavailable on attached server: ${serverUrl}. ` +
            "Restart OpenCode with OPENCODE_ENABLE_QUESTION_TOOL=true or use the Vela-managed server."
        );
      }
      return { url: serverUrl, managed: false, child: undefined };
    }
  }

  const url = new URL(serverUrl);
  if (!isLoopbackHost(url.hostname) || env.VELA_OPENCODE_AUTO_START === "0") {
    throw new Error(`OpenCode server is unreachable: ${serverUrl}`);
  }

  const errors = [];
  for (const candidateUrl of openCodeServerUrlCandidates(env, serverUrl)) {
    const candidate = new URL(candidateUrl);
    const readiness = await probeOpenCodeServerReadiness(candidateUrl, fetchImpl, probeTimeoutMs);
    if (readiness.reachable) {
      try {
        await ensureLoopbackPortAvailableForDev(candidate.port || "4096", {
          root: deps.root ?? projectRoot,
          label: "OpenCode server",
          isPortAvailable: deps.isPortAvailable,
          listenerPids: deps.listenerPids,
          isOwnedProcess: deps.isOwnedProcess,
          kill: deps.kill,
          sleep: deps.sleep
        });
      } catch {
        errors.push(
          `${candidateUrl}: existing OpenCode server is reachable` +
            (readiness.questionToolAvailable ? "" : " but the question tool is unavailable") +
            "; stop it before starting Vela or set VELA_OPENCODE_ATTACH_EXISTING=1 to reuse a compatible server"
        );
        continue;
      }
    }
    for (const command of openCodeServerCommandCandidates(env, deps.root ?? projectRoot)) {
      try {
        deps.log?.(`OpenCode server unavailable at ${candidateUrl}; starting ${command} serve.`);
        const child = (deps.spawn ?? spawn)(command, ["serve", "--hostname", candidate.hostname, "--port", candidate.port || "4096"], {
          cwd: managedEnv.VELA_SANDBOX_REPO_PATH ?? projectRoot,
          env: { ...managedEnv, VELA_OPENCODE_SERVER_URL: candidateUrl },
          detached: canUseProcessGroups(),
          stdio: "inherit"
        });

        await waitForOpenCodeServer(candidateUrl, {
          child,
          fetch: fetchImpl,
          sleep: deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
          probeTimeoutMs
        });
        return { url: candidateUrl, managed: true, child, command };
      } catch (error) {
        errors.push(`${candidateUrl} ${command}: ${formatError(error)}`);
      }
    }
  }

  throw new Error(`OpenCode server could not be started for ${serverUrl}. Tried ${errors.join("; ")}`);
}

/**
 * @param {import("./opencode-profile.mjs").OpenCodeDataSchemaReport} report
 */
export function assertOpenCodeDataSchemaCompatible(report) {
  if (report.compatible) {
    return;
  }
  throw new Error(
    [
      `OpenCode data schema is incompatible with pinned opencode-ai ${pinnedOpenCodeVersion}.`,
      `dbPath: ${report.dbPath}`,
      `issues: ${report.issues.join("; ")}`,
      "repair: stop the Vela dev runtime, then run `pnpm run opencode:refresh -- --repair-schema`"
    ].join("\n")
  );
}

/**
 * @param {Record<string, string | undefined>} env
 * @param {string} serverUrl
 */
function openCodeServerUrlCandidates(env, serverUrl) {
  const url = new URL(serverUrl);
  const start = Number(url.port || env.VELA_OPENCODE_PORT_START || "4096");
  const attempts = Math.max(1, Number(env.VELA_OPENCODE_PORT_ATTEMPTS ?? "10"));
  return Array.from({ length: attempts }, (_, index) => {
    const candidate = new URL(url.toString());
    candidate.port = String(start + index);
    return candidate.toString().replace(/\/$/, "");
  });
}

/**
 * @param {Record<string, string | undefined>} env
 * @param {string} root
 */
export function openCodeServerCommandCandidates(env, root = projectRoot) {
  const bundledCommand = resolve(root, "node_modules/.bin", process.platform === "win32" ? "opencode.cmd" : "opencode");
  return uniqueStrings([
    env.VELA_OPENCODE_SERVER_COMMAND,
    env.VELA_OPENCODE_BIN,
    "opencode",
    existsSync(bundledCommand) ? bundledCommand : undefined
  ]);
}

/**
 * @param {string} serverUrl
 * @param {typeof fetch} fetchImpl
 * @param {number} [timeoutMs]
 */
async function fetchOpenCodeProbe(serverUrl, path, fetchImpl, timeoutMs = 1000) {
  const controller = new AbortController();
  let timeout;
  try {
    return await Promise.race([
      fetchImpl(new URL(path, serverUrl).toString(), { method: "GET", signal: controller.signal }),
      new Promise((_, reject) => {
        const timeoutError = new Error(`OpenCode readiness probe timed out after ${timeoutMs}ms`);
        timeoutError.name = "TimeoutError";
        timeout = setTimeout(() => {
          controller.abort();
          reject(timeoutError);
        }, timeoutMs);
        timeout.unref?.();
      })
    ]);
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}

async function probeOpenCodeServer(serverUrl, fetchImpl, timeoutMs = 1000) {
  try {
    const response = await fetchOpenCodeProbe(serverUrl, "/session/status", fetchImpl, timeoutMs);
    return response.ok;
  } catch {
    return false;
  }
}

async function probeOpenCodeServerReadiness(serverUrl, fetchImpl, timeoutMs = 1000) {
  if (!await probeOpenCodeServer(serverUrl, fetchImpl, timeoutMs)) {
    return { reachable: false, questionToolAvailable: false };
  }
  try {
    const response = await fetchOpenCodeProbe(serverUrl, "/experimental/tool/ids", fetchImpl, timeoutMs);
    if (!response.ok) {
      return { reachable: true, questionToolAvailable: false };
    }
    const toolIds = await response.json();
    return { reachable: true, questionToolAvailable: Array.isArray(toolIds) && toolIds.includes("question") };
  } catch {
    return { reachable: true, questionToolAvailable: false };
  }
}

export async function waitForVelaApiReadiness(apiBaseUrl, deps = {}) {
  const fetchImpl = deps.fetch ?? fetch;
  const sleepImpl = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const deadline = Date.now() + (deps.timeoutMs ?? 30000);
  let childFailure;
  deps.child?.once?.("error", (error) => {
    childFailure = error;
  });
  deps.child?.once?.("exit", (code, signal) => {
    childFailure = new Error(`Vela API process exited before becoming ready (${signal ?? code ?? "unknown"})`);
  });

  while (Date.now() < deadline) {
    if (childFailure) throw childFailure;
    try {
      const response = await fetchOpenCodeProbe(apiBaseUrl, "/api/runtime/status", fetchImpl, deps.probeTimeoutMs ?? 1000);
      if (response.ok) return;
    } catch {
      // keep probing until the API finishes booting or the child exits
    }
    await sleepImpl(250);
  }

  deps.child?.kill?.("SIGTERM");
  throw new Error(`Vela API did not become reachable: ${apiBaseUrl}`);
}

/**
 * @param {number} port
 */
async function isLoopbackPortAvailable(port) {
  return new Promise((resolvePort) => {
    const server = createServer();
    server.once("error", () => resolvePort(false));
    server.once("listening", () => {
      server.close(() => resolvePort(true));
    });
    server.listen(port, "127.0.0.1");
  });
}

/**
 * @param {number} port
 */
export function findLoopbackTcpListenerPids(port) {
  const inodes = new Set([...tcpListenerInodes("/proc/net/tcp", port), ...tcpListenerInodes("/proc/net/tcp6", port)]);
  if (inodes.size === 0 || !existsSync("/proc")) {
    return [];
  }

  const pids = [];
  for (const entry of readdirSync("/proc", { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) {
      continue;
    }
    const fdDir = `/proc/${entry.name}/fd`;
    if (!existsSync(fdDir)) {
      continue;
    }
    try {
      for (const fd of readdirSync(fdDir)) {
        try {
          const target = readlinkSync(`${fdDir}/${fd}`);
          const match = /^socket:\[(\d+)\]$/.exec(target);
          if (match && inodes.has(match[1])) {
            pids.push(Number(entry.name));
            break;
          }
        } catch {
          // Processes can exit while /proc is being scanned.
        }
      }
    } catch {
      // Ignore processes owned by another user or gone during scanning.
    }
  }
  return Array.from(new Set(pids));
}

/**
 * @param {string} path
 * @param {number} port
 */
function tcpListenerInodes(path, port) {
  if (!existsSync(path)) {
    return [];
  }
  const portHex = Number.isInteger(port) ? port.toString(16).toUpperCase().padStart(4, "0") : undefined;
  const inodes = [];
  for (const line of readFileSync(path, "utf8").trim().split(/\r?\n/).slice(1)) {
    const parts = line.trim().split(/\s+/);
    const localAddress = parts[1] ?? "";
    const state = parts[3] ?? "";
    const inode = parts[9] ?? "";
    if (state === "0A" && (!portHex || localAddress.endsWith(`:${portHex}`)) && inode) {
      inodes.push(inode);
    }
  }
  return inodes;
}

/**
 * @param {number} pid
 * @param {string} root
 */
export function isLikelyVelaDevProcess(pid, root = projectRoot) {
  let environ = "";
  let cmdline = "";
  let cwd;
  try {
    environ = readFileSync(`/proc/${pid}/environ`, "utf8");
  } catch {
    // /proc may be unavailable or the process may have exited.
  }
  try {
    cmdline = readFileSync(`/proc/${pid}/cmdline`, "utf8");
  } catch {
    // /proc may be unavailable or the process may have exited.
  }
  try {
    cwd = readlinkSync(`/proc/${pid}/cwd`);
  } catch {
    // /proc may be unavailable or the process may have exited.
  }
  return isVelaDevProcessMetadata({ environ, cmdline, cwd }, root);
}

/**
 * @param {{ environ?: string; cmdline?: string; cwd?: string }} metadata
 * @param {string} [root]
 */
export function isVelaDevProcessMetadata(metadata, root = projectRoot) {
  const environ = metadata.environ ?? "";
  const cmdline = metadata.cmdline ?? "";
  const profileRoot = resolve(root, DEFAULT_VELA_OPENCODE_PROFILE_ROOT);
  const opencodeConfigDir = resolve(profileRoot, "xdg/config/opencode");
  if (
    environ.includes(`VELA_PROJECT_ROOT=${root}\0`) ||
    environ.includes(`VELA_OPENCODE_PROFILE_ROOT=${profileRoot}\0`) ||
    environ.includes(`OPENCODE_CONFIG_DIR=${opencodeConfigDir}\0`)
  ) {
    return true;
  }
  if (metadata.cwd === root && cmdline.includes("scripts/dev-runtime.mjs")) {
    return true;
  }
  return cmdline.includes(root);
}

/**
 * @param {string} serverUrl
 * @param {{ child?: { once?: Function; kill?: Function }; fetch: typeof fetch; sleep: (ms: number) => Promise<void>; probeTimeoutMs?: number }} deps
 */
async function waitForOpenCodeServer(serverUrl, deps) {
  const deadline = Date.now() + 60000;
  let childFailure;
  deps.child?.once?.("error", (error) => {
    childFailure = error;
  });
  deps.child?.once?.("exit", (code, signal) => {
    childFailure = new Error(`OpenCode server process exited before becoming ready (${signal ?? code ?? "unknown"})`);
  });
  while (Date.now() < deadline) {
    if (childFailure) {
      throw childFailure;
    }
    const readiness = await probeOpenCodeServerReadiness(serverUrl, deps.fetch, deps.probeTimeoutMs ?? 1000);
    if (readiness.reachable && readiness.questionToolAvailable) {
      await deps.sleep(50);
      if (childFailure) {
        throw childFailure;
      }
      return;
    }
    await deps.sleep(250);
  }
  deps.child?.kill?.("SIGTERM");
  throw new Error(`OpenCode server did not become reachable with the question tool enabled: ${serverUrl}`);
}

function canUseProcessGroups() {
  return process.platform !== "win32";
}

function terminateChildTree(child, signal = "SIGTERM") {
  if (!child || child.killed) {
    return;
  }
  if (canUseProcessGroups() && typeof child.pid === "number") {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // Fall back to killing the direct child below. The process may already be gone.
    }
  }
  child.kill?.(signal);
}

function isLoopbackHost(hostname) {
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
}

function uniqueStrings(values) {
  return Array.from(new Set(values.filter((value) => typeof value === "string" && value.trim()).map((value) => value.trim())));
}

function formatError(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * @param {Record<string, string | undefined>} env
 */
function webSafeEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !isSensitiveWebEnvKey(key)));
}

/**
 * @param {string} key
 */
function isSensitiveWebEnvKey(key) {
  return /(?:^|_)(?:API_)?KEY$/i.test(key) || /(?:^|_)TOKEN$/i.test(key) || /(?:^|_)SECRET$/i.test(key);
}

function launchFlag(input) {
  return ["1", "true", "yes", "on"].includes(input?.trim().toLowerCase() ?? "");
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
  console.log(`Usage: pnpm run dev:runtime -- --repo <path> [--opencode http://127.0.0.1:4096] [--port 8787] [--web] [--web-port 5173] [--opencode-app-port 5174] [--opencode-app /path/to/opencode] [--opencode-shell-chrome] [--fixed]
       pnpm run dev:runtime -- --stop

Examples:
  pnpm run dev:runtime -- --repo ../conduit-realworld-example-app
  pnpm run dev:runtime -- --stop
  pnpm run dev:runtime -- --repo ../conduit-realworld-example-app --web
  pnpm run dev:runtime -- --repo ../conduit-realworld-example-app --web --fixed
  pnpm run dev:runtime -- --repo ../conduit-realworld-example-app --web --opencode-shell-chrome
  pnpm run dev:runtime -- --repo ../conduit-realworld-example-app --web --opencode-app-port 5174
  pnpm run dev:runtime -- --repo ../conduit-realworld-example-app --web --opencode-app ../opencode --opencode-app-port 5174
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
  if (args.stop) {
    const result = stopVelaDevRuntime(projectRoot);
    const stopped = result.recorded.stopped.length + result.orphans.stopped.length;
    console.log(stopped === 0 ? "No Vela-owned dev runtime process found." : `Stopped ${stopped} Vela-owned dev runtime process(es).`);
    return;
  }

  let runtimeEnv = buildRuntimeDevEnv(args, loadLocalDevEnv(projectRoot, env));
  const previousRuntime = stopVelaDevRuntime(projectRoot);
  const stoppedPreviousRuntime = previousRuntime.recorded.stopped.length + previousRuntime.orphans.stopped.length;
  if (stoppedPreviousRuntime > 0) {
    console.log(`Stopped ${stoppedPreviousRuntime} previous Vela-owned dev runtime process(es).`);
  }
  await ensureLoopbackPortAvailableForDev(runtimeEnv.VELA_API_PORT, { label: "Vela API" });
  console.log(`Starting Vela API on http://127.0.0.1:${runtimeEnv.VELA_API_PORT}`);
  console.log(`Sandbox repo: ${runtimeEnv.VELA_SANDBOX_REPO_PATH}`);

  const children = [];
  const opencodeServer = await ensureOpenCodeServer(runtimeEnv, { log: console.log });
  if (opencodeServer.url !== runtimeEnv.VELA_OPENCODE_SERVER_URL) {
    console.log(`OpenCode server: ${opencodeServer.url} (managed fallback from ${runtimeEnv.VELA_OPENCODE_SERVER_URL})`);
  } else {
    console.log(`OpenCode server: ${runtimeEnv.VELA_OPENCODE_SERVER_URL}`);
  }
  runtimeEnv = { ...runtimeEnv, VELA_OPENCODE_SERVER_URL: opencodeServer.url };
  if (opencodeServer.child) {
    children.push(opencodeServer.child);
  }
  const apiProcess = buildApiDevProcess(args, projectRoot);
  const apiChild = spawn(apiProcess.command, apiProcess.args, {
    cwd: apiProcess.cwd,
    env: runtimeEnv,
    detached: canUseProcessGroups(),
    stdio: "inherit"
  });
  children.push(apiChild);
  await waitForVelaApiReadiness(`http://127.0.0.1:${runtimeEnv.VELA_API_PORT}`, { child: apiChild, fetch, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) });

  if (args.web) {
    const webEnv = buildWebDevEnv(args, runtimeEnv);
    const webPort = webEnv.VELA_WEB_PORT ?? "5173";
    await ensureLoopbackPortAvailableForDev(webPort, { label: "Vela home" });
    console.log(`Starting ${args.fixed ? "fixed " : ""}Vela home on http://127.0.0.1:${webPort}`);
    console.log(`Web API proxy: ${webEnv.VELA_API_PROXY_TARGET}`);
    const webProcess = buildWebDevProcess({ ...args, webPort }, projectRoot);
    const webChild = spawn(webProcess.command, webProcess.args, {
      cwd: webProcess.cwd,
      env: webEnv,
      detached: canUseProcessGroups(),
      stdio: "inherit"
    });
    children.push(webChild);
  }

  if (shouldStartOpenCodeApp(args, runtimeEnv)) {
    const appEnv = buildOpenCodeAppDevEnv(args, runtimeEnv);
    const appProcess = buildOpenCodeAppDevProcess(args, runtimeEnv);
    await ensureLoopbackPortAvailableForDev(appProcess.port, { label: "OpenCode app task shell" });
    console.log(
      `Starting ${appProcess.kind === "vendored" ? "vendored " : ""}OpenCode app task shell on http://127.0.0.1:${appProcess.port}`
    );
    console.log(`OpenCode app server target: ${appEnv.VITE_OPENCODE_SERVER_HOST}:${appEnv.VITE_OPENCODE_SERVER_PORT}`);
    if (args.web) {
      console.log("Use the Vela home URL first; the OpenCode app URL is opened by task detail routes after task creation.");
    }
    const appChild = spawn(appProcess.command, appProcess.args, {
      cwd: appProcess.cwd,
      env: appEnv,
      detached: canUseProcessGroups(),
      stdio: "inherit"
    });
    children.push(appChild);
  }

  writeDevRuntimeState(
    {
      schemaVersion: 1,
      parentPid: process.pid,
      startedAt: new Date().toISOString(),
      apiPort: runtimeEnv.VELA_API_PORT,
      databasePath: runtimeEnv.VELA_DATABASE_PATH,
      activeDatabasePath: runtimeEnv.VELA_DATABASE_PATH,
      webPort: args.web ? buildWebDevEnv(args, runtimeEnv).VELA_WEB_PORT ?? "5173" : undefined,
      opencodeServerUrl: runtimeEnv.VELA_OPENCODE_SERVER_URL,
      opencodeProfileRoot: runtimeEnv.VELA_OPENCODE_PROFILE_ROOT,
      opencodeConfigDir: runtimeEnv.OPENCODE_CONFIG_DIR,
      opencodeDataHome: runtimeEnv.XDG_DATA_HOME,
      opencodeModel: runtimeEnv.VELA_OPENCODE_MODEL,
      opencodeAppPort: shouldStartOpenCodeApp(args, runtimeEnv) ? buildOpenCodeAppDevProcess(args, runtimeEnv).port : undefined,
      children: children.map((child) => ({ pid: child.pid })).filter((child) => Number.isInteger(child.pid))
    },
    projectRoot
  );

  let shuttingDown = false;

  const stopChildren = (signal) => {
    for (const child of children) {
      terminateChildTree(child, signal);
    }
  };

  const terminateFromSignal = (signal) => {
    shuttingDown = true;
    stopChildren(signal);
    process.exitCode = signalExitCode(signal);
    setTimeout(() => {
      stopChildren("SIGTERM");
      process.exit(process.exitCode ?? 1);
    }, 1500).unref();
  };

  process.once("SIGINT", () => {
    terminateFromSignal("SIGINT");
  });
  process.once("SIGTERM", () => {
    terminateFromSignal("SIGTERM");
  });
  process.once("SIGHUP", () => {
    terminateFromSignal("SIGHUP");
  });
  process.once("exit", () => {
    stopChildren("SIGTERM");
    const state = readDevRuntimeState(projectRoot);
    if (state?.parentPid === process.pid) {
      rmSync(devRuntimeStatePath(projectRoot), { force: true });
    }
  });

  const restartWeb = () => {
    const webEnv = buildWebDevEnv(args, runtimeEnv);
    const webPort = webEnv.VELA_WEB_PORT ?? "5173";
    console.log(`[dev-runtime] web exited unexpectedly — restarting on http://127.0.0.1:${webPort}`);
    const webProcess = buildWebDevProcess({ ...args, webPort }, projectRoot);
    const webChild = spawn(webProcess.command, webProcess.args, {
      cwd: webProcess.cwd,
      env: webEnv,
      detached: canUseProcessGroups(),
      stdio: "inherit"
    });
    // Replace the old web child in the children array
    // Web is always children[children.length-1-or-2] depending on OpenCode app presence
    const webIndex = children.findIndex((c) => c.exitCode !== null || c.killed);
    if (webIndex >= 0) {
      children[webIndex] = webChild;
    } else {
      children.push(webChild);
    }
    webChild.on("exit", (code, signal) => {
      if (shuttingDown) return;
      console.log(`[dev-runtime] web exited with code ${code} signal ${signal} — restarting`);
      restartWeb();
    });
  };

  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    const isWeb = args.web && i === children.length - (shouldStartOpenCodeApp(args, runtimeEnv) ? 2 : 1);
    child.on("exit", (code, signal) => {
      if (shuttingDown) return;
      if (isWeb) {
        console.log(`[dev-runtime] web exited with code ${code} signal ${signal} — restarting`);
        restartWeb();
        return;
      }
      // Non-web child exited unexpectedly — kill all and propagate
      stopChildren(signal ?? "SIGTERM");
      if (signal) {
        process.kill(process.pid, signal);
        return;
      }
      process.exitCode = code ?? 0;
    });
  }
}

function signalExitCode(signal) {
  const signalNumbers = { SIGHUP: 1, SIGINT: 2, SIGTERM: 15 };
  return 128 + (signalNumbers[signal] ?? 1);
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
