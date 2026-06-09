#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { devRuntimeStatePath, ensureVelaOpenCodeWorkflowProfile } from "./dev-runtime.mjs";
import { DEFAULT_VELA_OPENCODE_PROFILE_ROOT } from "./vela-paths.mjs";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const require = createRequire(import.meta.url);
export const pinnedOpenCodeVersion = "1.15.11";

/**
 * @typedef {{
 *   root?: string;
 *   env?: Record<string, string | undefined>;
 *   profileRoot?: string;
 *   configDir?: string;
 * }} InspectOpenCodeProfileInput
 */

/**
 * @param {InspectOpenCodeProfileInput} [input]
 */
export function inspectOpenCodeProfile(input = {}) {
  const root = input.root ?? projectRoot;
  const env = input.env ?? process.env;
  const profileRoot = resolvePath(input.profileRoot ?? env.VELA_OPENCODE_PROFILE_ROOT ?? DEFAULT_VELA_OPENCODE_PROFILE_ROOT, root);
  const configDir = resolvePath(input.configDir, root) ?? join(profileRoot, "xdg/config/opencode");
  const configPath = join(configDir, "opencode.json");
  const rootConfigPath = join(root, "opencode.json");
  const rootConfigExists = existsSync(rootConfigPath);
  const envModelOverride = nonEmptyString(env.VELA_OPENCODE_MODEL);
  const deprecatedFallbackModel = nonEmptyString(env.VELA_OPENCODE_FALLBACK_MODEL);

  if (!existsSync(configPath)) {
    return {
      rootConfigPath,
      rootConfigExists,
      profileRoot,
      configDir,
      configPath,
      exists: false,
      configModel: undefined,
      envModelOverride,
      deprecatedFallbackModel,
      browserModelSelectionRisk: browserModelSelectionRisk(),
      devRuntime: inspectDevRuntimeProfileBinding({ root, expectedProfileRoot: profileRoot }),
      providers: []
    };
  }

  const config = JSON.parse(readFileSync(configPath, "utf8"));
  const providers = Object.entries(isRecord(config.provider) ? config.provider : {}).map(([id, value]) =>
    inspectProvider(id, value, configDir)
  );
  const agents = Object.keys(isRecord(config.agent) ? config.agent : {}).sort();
  const commands = Object.keys(isRecord(config.command) ? config.command : {}).sort();
  const plugins = Array.isArray(config.plugin) ? config.plugin.filter((item) => typeof item === "string").sort() : [];

  return {
    rootConfigPath,
    rootConfigExists,
    profileRoot,
    configDir,
    configPath,
    exists: true,
    configModel: typeof config.model === "string" ? config.model : undefined,
    envModelOverride,
    deprecatedFallbackModel,
    browserModelSelectionRisk: browserModelSelectionRisk(),
    devRuntime: inspectDevRuntimeProfileBinding({ root, expectedProfileRoot: profileRoot }),
    agents,
    commands,
    plugins,
    providers
  };
}

/**
 * @param {ReturnType<typeof inspectOpenCodeProfile>} report
 */
export function formatOpenCodeProfileInspection(report) {
  const lines = [
    "Vela OpenCode profile",
    `rootConfigPath: ${report.rootConfigPath}`,
    `rootConfigExists: ${report.rootConfigExists ? "yes" : "no"}`,
    `profileRoot: ${report.profileRoot}`,
    `configDir: ${report.configDir}`,
    `configPath: ${report.configPath}`,
    `configExists: ${report.exists ? "yes" : "no"}`,
    `configModel: ${report.configModel ?? "(not configured)"}`,
    `envModelOverride: ${report.envModelOverride ?? "(not set)"}`,
    `deprecatedFallbackModel: ${report.deprecatedFallbackModel ? `${report.deprecatedFallbackModel} (ignored)` : "(not set)"}`,
    `browserModelSelection: ${report.browserModelSelectionRisk}`
  ];
  lines.push("");
  lines.push("Vela dev runtime binding");
  if (!report.devRuntime?.recorded) {
    lines.push(`statePath: ${report.devRuntime?.statePath ?? "(unknown)"}`);
    lines.push("recorded: no");
  } else {
    lines.push(`statePath: ${report.devRuntime.statePath}`);
    lines.push("recorded: yes");
    lines.push(`stateProfileRoot: ${report.devRuntime.stateProfileRoot ?? "(not recorded)"}`);
    lines.push(`liveProfileRoots: ${report.devRuntime.liveProfileRoots.length > 0 ? report.devRuntime.liveProfileRoots.join(", ") : "(none)"}`);
    lines.push(`profileMatchesCurrentConfig: ${report.devRuntime.matchesExpected ? "yes" : "no"}`);
    if (!report.devRuntime.matchesExpected) {
      lines.push("warning: running dev runtime may still use a stale OpenCode profile; restart Vela dev runtime");
    }
  }
  if (!report.exists) {
    return lines.join("\n");
  }

  lines.push(`agents: ${report.agents.length > 0 ? report.agents.join(", ") : "(none)"}`);
  lines.push(`commands: ${report.commands.length > 0 ? report.commands.join(", ") : "(none)"}`);
  lines.push(`plugins: ${report.plugins.length > 0 ? report.plugins.join(", ") : "(none)"}`);

  for (const provider of report.providers) {
    lines.push("");
    lines.push(`provider ${provider.id}`);
    lines.push(`  name: ${provider.name ?? "(unnamed)"}`);
    lines.push(`  models: ${provider.models.length > 0 ? provider.models.join(", ") : "(none)"}`);
    lines.push(`  baseURL: ${provider.baseURL ?? "(not configured)"}`);
    lines.push(`  apiKey: ${provider.apiKeyRef ?? "(not configured)"}`);
    if (provider.envRefs.length > 0) {
      lines.push(`  env: ${provider.envRefs.join(", ")}`);
    }
    if (provider.keyFile) {
      lines.push(
        `  keyFile: ${provider.keyFile} exists=${provider.keyExists ? "yes" : "no"} bytes=${provider.keyBytes ?? 0} sha256=${provider.keySha256 ?? "missing"} tail=${provider.keyTail ?? "missing"}`
      );
    }
  }
  return lines.join("\n");
}

function nonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function browserModelSelectionRisk() {
  return "legacy entries without modelSource=user are ignored as model overrides";
}

/**
 * @param {{ root: string; expectedProfileRoot: string }} input
 */
export function inspectDevRuntimeProfileBinding(input) {
  const statePath = devRuntimeStatePath(input.root);
  if (!existsSync(statePath)) {
    return {
      statePath,
      recorded: false,
      stateProfileRoot: undefined,
      liveProfileRoots: [],
      matchesExpected: true
    };
  }
  const state = readJsonFile(statePath);
  const pids = [
    state.parentPid,
    ...(Array.isArray(state.children) ? state.children.map((child) => child?.pid) : [])
  ].filter((pid) => Number.isInteger(pid) && pid > 0);
  const liveProfileRoots = uniqueStrings(pids.map((pid) => readProcessEnvValue(pid, "VELA_OPENCODE_PROFILE_ROOT")).filter(Boolean));
  const stateProfileRoot = typeof state.opencodeProfileRoot === "string" && state.opencodeProfileRoot.trim()
    ? state.opencodeProfileRoot.trim()
    : undefined;
  const candidates = [...liveProfileRoots, ...(stateProfileRoot ? [stateProfileRoot] : [])];
  return {
    statePath,
    recorded: true,
    stateProfileRoot,
    liveProfileRoots,
    matchesExpected: candidates.length === 0 || candidates.every((value) => resolvePath(value, input.root) === input.expectedProfileRoot)
  };
}

function readJsonFile(filePath) {
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function readProcessEnvValue(pid, key) {
  try {
    const prefix = `${key}=`;
    const entry = readFileSync(`/proc/${pid}/environ`, "utf8")
      .split("\0")
      .find((item) => item.startsWith(prefix));
    return entry?.slice(prefix.length)?.trim() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * @typedef {{
 *   dbPath: string;
 *   exists: boolean;
 *   compatible: boolean;
 *   issues: string[];
 *   columns?: Array<{ name: string; type?: string; notnull?: number; dflt_value?: unknown }>;
 * }} OpenCodeDataSchemaReport
 */

/**
 * @param {{
 *   root?: string;
 *   env?: Record<string, string | undefined>;
 *   profileRoot?: string;
 * }} [input]
 * @returns {Promise<OpenCodeDataSchemaReport>}
 */
export async function inspectOpenCodeDataSchema(input = {}) {
  const root = input.root ?? projectRoot;
  const env = input.env ?? process.env;
  const profileRoot = resolvePath(input.profileRoot ?? env.VELA_OPENCODE_PROFILE_ROOT ?? DEFAULT_VELA_OPENCODE_PROFILE_ROOT, root);
  const dbPath = join(profileRoot, "xdg/data/opencode/opencode.db");
  if (!existsSync(dbPath)) {
    return diagnoseOpenCodeSessionMessageColumns({ dbPath, exists: false, columns: [] });
  }

  let db;
  try {
    const Database = require(require.resolve("better-sqlite3", { paths: [join(root, "packages/storage"), root] }));
    db = new Database(dbPath, { readonly: true, fileMustExist: true });
    const columns = db.prepare("PRAGMA table_info(session_message)").all();
    return diagnoseOpenCodeSessionMessageColumns({ dbPath, exists: true, columns });
  } catch (error) {
    return {
      dbPath,
      exists: true,
      compatible: false,
      issues: [`could not inspect OpenCode data schema: ${error instanceof Error ? error.message : String(error)}`]
    };
  } finally {
    db?.close?.();
  }
}

/**
 * @param {{
 *   dbPath: string;
 *   exists: boolean;
 *   columns?: Array<{ name: string; type?: string; notnull?: number; dflt_value?: unknown }>;
 * }} input
 * @returns {OpenCodeDataSchemaReport}
 */
export function diagnoseOpenCodeSessionMessageColumns(input) {
  const columns = input.columns ?? [];
  const issues = [];
  const seq = columns.find((column) => column.name === "seq");
  if (seq && Number(seq.notnull) === 1 && seq.dflt_value == null) {
    issues.push(`session_message.seq is NOT NULL without a default; opencode-ai ${pinnedOpenCodeVersion} does not write this column`);
  }

  return {
    dbPath: input.dbPath,
    exists: input.exists,
    compatible: issues.length === 0,
    issues,
    columns
  };
}

/**
 * @param {OpenCodeDataSchemaReport} report
 */
export function formatOpenCodeDataSchemaInspection(report) {
  const lines = [
    "Vela OpenCode data",
    `dbPath: ${report.dbPath}`,
    `dbExists: ${report.exists ? "yes" : "no"}`,
    `compatible: ${report.compatible ? "yes" : "no"}`,
    `pinnedOpenCode: ${pinnedOpenCodeVersion}`
  ];
  if (report.issues.length > 0) {
    lines.push("issues:");
    for (const issue of report.issues) {
      lines.push(`  - ${issue}`);
    }
    lines.push("repair: stop the Vela dev runtime, then run `pnpm run opencode:refresh -- --repair-schema` to back up the incompatible DB and let OpenCode recreate it");
  }
  return lines.join("\n");
}

/**
 * @param {OpenCodeDataSchemaReport} report
 * @param {{ timestamp?: string }} [options]
 */
export function repairOpenCodeDataSchema(report, options = {}) {
  if (report.compatible || !report.exists) {
    return {
      repaired: false,
      skipped: true,
      reason: report.compatible ? "schema is already compatible" : "database does not exist",
      moved: []
    };
  }

  const timestamp = options.timestamp ?? new Date().toISOString().replace(/[-:.]/g, "").replace(/Z$/, "Z");
  const moved = [];
  for (const path of [report.dbPath, `${report.dbPath}-wal`, `${report.dbPath}-shm`]) {
    if (!existsSync(path)) {
      continue;
    }
    const backupPath = `${path}.backup-${timestamp}`;
    renameSync(path, backupPath);
    moved.push({ from: path, to: backupPath });
  }
  return {
    repaired: moved.length > 0,
    skipped: moved.length === 0,
    reason: moved.length > 0 ? undefined : "no database files found",
    moved
  };
}

function inspectProvider(id, value, configDir) {
  const provider = isRecord(value) ? value : {};
  const options = isRecord(provider.options) ? provider.options : {};
  const apiKey = typeof options.apiKey === "string" ? options.apiKey : undefined;
  const fileRef = extractFileToken(apiKey);
  const envRef = extractEnvToken(apiKey);
  const keyPath = fileRef ? resolveSecretPath(fileRef, configDir) : undefined;
  const key = keyPath && existsSync(keyPath) ? readFileSync(keyPath, "utf8").trim() : undefined;
  const envRefs = uniqueStrings([
    ...(Array.isArray(provider.env) ? provider.env.filter((item) => typeof item === "string") : []),
    ...(envRef ? [envRef] : [])
  ]);

  return {
    id,
    name: typeof provider.name === "string" ? provider.name : undefined,
    baseURL: typeof options.baseURL === "string" ? options.baseURL : undefined,
    apiKeyRef: apiKey ? redactApiKeyRef(apiKey) : undefined,
    envRefs,
    models: Object.keys(isRecord(provider.models) ? provider.models : {}),
    ...(fileRef
      ? {
          keyFile: fileRef,
          keyPath,
          keyExists: Boolean(key),
          ...(key ? fingerprintSecret(key) : {})
        }
      : {})
  };
}

/**
 * @param {string | undefined} value
 */
export function extractFileToken(value) {
  if (typeof value !== "string") {
    return undefined;
  }
  return value.match(/^\{file:([^}]+)\}$/)?.[1]?.trim();
}

/**
 * @param {string | undefined} value
 */
export function extractEnvToken(value) {
  if (typeof value !== "string") {
    return undefined;
  }
  return value.match(/^\{env:([^}]+)\}$/)?.[1]?.trim();
}

/**
 * @param {string} value
 */
export function fingerprintSecret(value) {
  return {
    keyBytes: Buffer.byteLength(value),
    keySha256: createHash("sha256").update(value).digest("hex"),
    keyTail: value.slice(-4)
  };
}

function redactApiKeyRef(value) {
  if (extractFileToken(value) || extractEnvToken(value)) {
    return value;
  }
  return "(literal redacted)";
}

function resolveSecretPath(value, configDir) {
  if (value.startsWith("~/")) {
    return join(homedir(), value.slice(2));
  }
  return isAbsolute(value) ? value : resolve(configDir, value);
}

function uniqueStrings(values) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function isRecord(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function resolvePath(value, root) {
  if (!value) {
    return undefined;
  }
  return isAbsolute(value) ? value : resolve(root, value);
}

function usage() {
  return [
    "Usage:",
    "  node scripts/opencode-profile.mjs [--profile-root <path>] [--config-dir <path>] [--ensure]",
    "",
    "Prints the effective Vela-owned OpenCode profile paths, providers, models, and key fingerprints.",
    "Secret values are never printed.",
    "By default this command is read-only. Use --ensure to generate or refresh Vela workflow files first."
  ].join("\n");
}

function parseArgs(argv) {
  const valueAfter = (flag) => {
    const index = argv.indexOf(flag);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  return {
    help: argv.includes("--help") || argv.includes("-h"),
    ensure: argv.includes("--ensure"),
    profileRoot: valueAfter("--profile-root"),
    configDir: valueAfter("--config-dir")
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(usage());
    process.exit(0);
  }
  Promise.resolve()
    .then(async () => {
      if (args.ensure) {
        await ensureVelaOpenCodeWorkflowProfile({ ...process.env, ...(args.profileRoot ? { VELA_OPENCODE_PROFILE_ROOT: args.profileRoot } : {}) }, projectRoot);
      }
      const profile = inspectOpenCodeProfile(args);
      const data = await inspectOpenCodeDataSchema({ ...args, root: projectRoot });
      console.log(`${formatOpenCodeProfileInspection(profile)}\n\n${formatOpenCodeDataSchemaInspection(data)}`);
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
