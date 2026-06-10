#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEFAULT_VELA_OPENCODE_PROFILE_ROOT } from "./vela-paths.mjs";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
let cachedProfileFiles;

/**
 * @typedef {{
 *   sourceConfigDir?: string;
 *   authorityEnv?: string;
 *   authorityEnvKey?: string;
 *   targetProfileRoot?: string;
 *   envPath?: string;
 *   providers?: string[];
 *   directProvider?: string;
 *   defaultModel?: string;
 *   hostConfigDir?: string;
 *   fromEnv?: boolean;
 *   normalizeRemoteHttpBaseURL?: boolean;
 *   help?: boolean;
 * }} SyncArgs
 */

/**
 * @param {string[]} argv
 * @returns {SyncArgs}
 */
export function parseSyncArgs(argv) {
  const tokens = argv ?? [];
  const valueAfter = (flag) => {
    const index = tokens.indexOf(flag);
    return index >= 0 ? tokens[index + 1] : undefined;
  };
  return {
    help: tokens.includes("--help") || tokens.includes("-h"),
    sourceConfigDir: valueAfter("--source-config-dir"),
    authorityEnv: valueAfter("--authority-env"),
    authorityEnvKey: valueAfter("--authority-env-key"),
    targetProfileRoot: valueAfter("--target-profile-root"),
    envPath: valueAfter("--env"),
    providers: splitCsv(valueAfter("--providers")),
    directProvider: valueAfter("--direct-provider"),
    defaultModel: valueAfter("--default-model"),
    hostConfigDir: valueAfter("--host-config-dir"),
    fromEnv: tokens.includes("--from-env"),
    normalizeRemoteHttpBaseURL: tokens.includes("--normalize-remote-http-base-url")
  };
}

/**
 * Explicit profile import/refresh. It copies provider config from an existing
 * OpenCode profile into Vela's own profile, then writes local-only secret files.
 *
 * The source env path and source key name are intentionally CLI inputs. Vela
 * runtime code must not keep a durable dependency on either.
 *
 * @param {SyncArgs & { root?: string }} input
 */
export function syncOpenCodeProfile(input) {
  const root = input.root ?? projectRoot;
  const sourceConfigDir = requirePath(input.sourceConfigDir, "Missing --source-config-dir", root);
  const authorityEnv = input.authorityEnv ? resolvePath(input.authorityEnv, root) : undefined;
  const authorityEnvKey = input.authorityEnvKey?.trim();
  if (authorityEnv && !authorityEnvKey) {
    throw new Error("Missing --authority-env-key");
  }
  const targetProfileRoot = resolvePath(input.targetProfileRoot ?? DEFAULT_VELA_OPENCODE_PROFILE_ROOT, root);
  const envPath = resolvePath(input.envPath ?? ".env", root);
  const providers = input.providers?.filter(Boolean) ?? [];
  if (providers.length === 0) {
    throw new Error("Missing --providers <provider-id>[,<provider-id>...]");
  }
  const sourceConfigPath = join(sourceConfigDir, "opencode.json");
  const sourceConfig = readJson(sourceConfigPath);
  const directProvider = requireString(input.directProvider, "Missing --direct-provider");
  const defaultModel =
    input.defaultModel?.trim() ||
    (typeof sourceConfig.model === "string" && sourceConfig.model.trim().length > 0 ? sourceConfig.model.trim() : "");
  if (!defaultModel) {
    throw new Error("Missing --default-model and source OpenCode config has no model field");
  }
  const targetConfigDir = join(targetProfileRoot, "xdg/config/opencode");
  mkdirSync(targetConfigDir, { recursive: true });

  const targetConfig = buildProfileConfig(sourceConfig, providers, defaultModel);
  for (const file of loadVelaOpenCodeProfileFiles(root).filter((entry) => entry.path !== "opencode.json")) {
    const target = join(targetConfigDir, file.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.content, "utf8");
  }
  writeFileSync(join(targetConfigDir, "opencode.json"), `${JSON.stringify(targetConfig, null, 2)}\n`, "utf8");

  for (const providerID of providers) {
    const provider = targetConfig.provider?.[providerID];
    if (!isRecord(provider)) {
      continue;
    }
    const keyFile = extractFileToken(provider.options?.apiKey);
    if (!keyFile) {
      continue;
    }
    const targetKeyPath = resolveSecretFileInConfigDir(targetConfigDir, keyFile);
    const sourceKeyPath = resolveSecretFileInConfigDir(sourceConfigDir, keyFile);
    if (providerID === directProvider && authorityEnv) {
      const authorityValue = readEnvFile(authorityEnv)[authorityEnvKey];
      if (!authorityValue) {
        throw new Error(`Missing ${authorityEnvKey} in authority env file`);
      }
      writeSecretFile(targetKeyPath, authorityValue);
      if (input.hostConfigDir) {
        writeSecretFile(resolveSecretFileInConfigDir(resolvePath(input.hostConfigDir, root), keyFile), authorityValue);
      }
      continue;
    }

    if (existsSync(sourceKeyPath)) {
      mkdirSync(dirname(targetKeyPath), { recursive: true });
      copyFileSync(sourceKeyPath, targetKeyPath);
      if (providerID === directProvider && input.hostConfigDir) {
        const hostKeyPath = resolveSecretFileInConfigDir(resolvePath(input.hostConfigDir, root), keyFile);
        mkdirSync(dirname(hostKeyPath), { recursive: true });
        copyFileSync(sourceKeyPath, hostKeyPath);
        chmodSync(hostKeyPath, 0o600);
      }
    }
  }

  updateEnvFile(envPath, {
    VELA_OPENCODE_PROFILE_ROOT: relativeEnvPath(targetProfileRoot, root)
  }, ["VELA_OPENCODE_MODEL", "VELA_OPENCODE_FALLBACK_MODEL"]);

  return {
    targetConfigPath: join(targetConfigDir, "opencode.json"),
    targetProfileRoot,
    envPath,
    providers
  };
}

/**
 * Build Vela's isolated OpenCode profile from explicit runtime/provider inputs.
 * This is the shared path for fresh-clone local recovery and cloud entrypoints:
 * provider/model/key material comes from caller-controlled env, while Vela
 * workflow agents/plugins/skills still come from buildVelaOpenCodeProfileFiles().
 *
 * @param {{
 *   root?: string;
 *   targetProfileRoot?: string;
 *   envPath?: string;
 *   provider: string;
 *   baseURL: string;
 *   apiKey: string;
 *   defaultModel: string;
 *   models?: string[];
 *   keyFile?: string;
 *   normalizeRemoteHttpBaseURL?: boolean;
 * }} input
 */
export function configureOpenCodeProfileFromEnv(input) {
  const root = input.root ?? projectRoot;
  const providerID = requireString(input.provider, "Missing provider");
  const baseURL = normalizeProviderBaseURL(requireString(input.baseURL, "Missing baseURL"), {
    normalizeRemoteHttp: input.normalizeRemoteHttpBaseURL === true
  });
  const apiKey = requireString(input.apiKey, "Missing apiKey");
  const defaultModel = normalizeDefaultModel(requireString(input.defaultModel, "Missing defaultModel"), providerID);
  const keyFile = input.keyFile?.trim() || ".litellm_api_key";
  const targetProfileRoot = resolvePath(input.targetProfileRoot ?? DEFAULT_VELA_OPENCODE_PROFILE_ROOT, root);
  const envPath = resolvePath(input.envPath ?? ".env", root);
  const targetConfigDir = join(targetProfileRoot, "xdg/config/opencode");
  mkdirSync(targetConfigDir, { recursive: true });

  const modelIDs = uniqueStrings([
    modelIDFromDefault(defaultModel, providerID),
    ...(input.models ?? []).map((model) => normalizeProviderModelID(model, providerID))
  ]);
  const provider = {
    [providerID]: {
      name: providerID,
      npm: "@ai-sdk/openai-compatible",
      options: {
        baseURL,
        apiKey: `{file:${keyFile}}`
      },
      models: Object.fromEntries(modelIDs.map((model) => [model, { name: model }]))
    }
  };
  const workflowFiles = loadVelaOpenCodeProfileFiles(root);
  const workflowConfig = JSON.parse(workflowFiles.find((file) => file.path === "opencode.json").content);
  const targetConfig = {
    provider,
    model: defaultModel,
    agent: workflowConfig.agent,
    command: workflowConfig.command,
    plugin: workflowConfig.plugin
  };

  for (const file of workflowFiles.filter((entry) => entry.path !== "opencode.json")) {
    const target = join(targetConfigDir, file.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.content, "utf8");
  }
  writeFileSync(join(targetConfigDir, "opencode.json"), `${JSON.stringify(targetConfig, null, 2)}\n`, "utf8");
  writeSecretFile(resolveSecretFileInConfigDir(targetConfigDir, keyFile), apiKey);
  updateEnvFile(envPath, {
    VELA_OPENCODE_PROFILE_ROOT: relativeEnvPath(targetProfileRoot, root)
  }, ["VELA_OPENCODE_FALLBACK_MODEL"]);

  return {
    targetConfigPath: join(targetConfigDir, "opencode.json"),
    targetProfileRoot,
    envPath,
    provider: providerID,
    defaultModel
  };
}

/**
 * @param {Record<string, unknown>} sourceConfig
 * @param {string[]} providers
 * @param {string} defaultModel
 */
export function buildProfileConfig(sourceConfig, providers, defaultModel) {
  const sourceProviders = isRecord(sourceConfig.provider) ? sourceConfig.provider : {};
  const provider = {};
  for (const providerID of providers) {
    const value = sourceProviders[providerID];
    if (!isRecord(value)) {
      throw new Error(`Provider not found in source OpenCode config: ${providerID}`);
    }
    provider[providerID] = cloneJsonObject(value);
  }
  ensureDefaultModelExists(provider, defaultModel);
  const workflowConfig = JSON.parse(loadVelaOpenCodeProfileFiles().find((file) => file.path === "opencode.json").content);
  return {
    ...(typeof sourceConfig.$schema === "string" ? { $schema: sourceConfig.$schema } : {}),
    provider,
    model: defaultModel,
    agent: workflowConfig.agent,
    command: workflowConfig.command,
    plugin: workflowConfig.plugin
  };
}

function cloneJsonObject(value) {
  return JSON.parse(JSON.stringify(value));
}

function loadVelaOpenCodeProfileFiles(root = projectRoot) {
  if (cachedProfileFiles) {
    return cachedProfileFiles;
  }
  const distIndex = join(root, "packages/opencode-runner/dist/index.js");
  if (!existsSync(distIndex)) {
    const build = spawnSync("pnpm", ["--filter", "@vela/core", "--filter", "@vela/opencode-runner", "build"], {
      cwd: root,
      stdio: "pipe",
      encoding: "utf8"
    });
    if (build.status !== 0) {
      throw new Error(`Failed to build Vela OpenCode profile generator: ${build.stderr || build.stdout}`);
    }
  }
  const loader = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      "const mod=await import(process.argv[1]); console.log(JSON.stringify(mod.buildVelaOpenCodeProfileFiles()));",
      pathToFileURL(distIndex).href
    ],
    {
      cwd: root,
      encoding: "utf8",
      stdio: "pipe"
    }
  );
  if (loader.status !== 0) {
    throw new Error(`Failed to load Vela OpenCode profile files: ${loader.stderr || loader.stdout}`);
  }
  cachedProfileFiles = JSON.parse(loader.stdout);
  return cachedProfileFiles;
}

function ensureDefaultModelExists(provider, defaultModel) {
  const slash = defaultModel.indexOf("/");
  if (slash <= 0 || slash >= defaultModel.length - 1) {
    throw new Error(`Invalid OpenCode default model: ${defaultModel}`);
  }
  const providerID = defaultModel.slice(0, slash);
  const modelID = defaultModel.slice(slash + 1);
  const selectedProvider = provider[providerID];
  if (!isRecord(selectedProvider)) {
    throw new Error(`Default model provider was not imported: ${providerID}`);
  }
  if (!isRecord(selectedProvider.models)) {
    selectedProvider.models = {};
  }
  if (!isRecord(selectedProvider.models[modelID])) {
    selectedProvider.models[modelID] = { name: modelID };
  }
}

function normalizeDefaultModel(value, providerID) {
  return value.startsWith(`${providerID}/`) ? value : `${providerID}/${value}`;
}

function modelIDFromDefault(defaultModel, providerID) {
  if (!defaultModel.startsWith(`${providerID}/`)) {
    throw new Error(`Default model provider mismatch: ${defaultModel}`);
  }
  return defaultModel.slice(providerID.length + 1);
}

function normalizeProviderModelID(value, providerID) {
  const trimmed = value.trim();
  return trimmed.startsWith(`${providerID}/`) ? trimmed.slice(providerID.length + 1) : trimmed;
}

function uniqueStrings(values) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

/**
 * @param {string} filePath
 */
export function readEnvFile(filePath) {
  const values = {};
  for (const rawLine of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const equals = line.indexOf("=");
    if (equals <= 0) {
      continue;
    }
    values[line.slice(0, equals).trim()] = unquoteEnvValue(line.slice(equals + 1).trim());
  }
  return values;
}

/**
 * @param {string} value
 */
export function extractFileToken(value) {
  if (typeof value !== "string") {
    return undefined;
  }
  return value.match(/^\{file:([^}]+)\}$/)?.[1]?.trim();
}

function writeSecretFile(filePath, value) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${value.replace(/\r?\n$/, "")}\n`, { encoding: "utf8", mode: 0o600 });
  chmodSync(filePath, 0o600);
}

function resolveSecretFileInConfigDir(configDir, keyFile) {
  const base = resolve(configDir);
  const candidate = isAbsolute(keyFile) ? resolve(keyFile) : resolve(base, keyFile);
  const rel = relative(base, candidate);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`OpenCode key file reference must stay inside OpenCode config directory: ${keyFile}`);
  }
  return candidate;
}

/**
 * @param {string} filePath
 * @param {Record<string, string>} updates
 * @param {string[]} removeKeys
 */
function updateEnvFile(filePath, updates, removeKeys = []) {
  const existing = existsSync(filePath) ? readFileSync(filePath, "utf8").split(/\r?\n/) : [];
  const remove = new Set(removeKeys);
  const seen = new Set();
  const lines = existing.flatMap((line) => {
    const key = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/)?.[1];
    if (key && remove.has(key)) {
      return [];
    }
    if (key && Object.prototype.hasOwnProperty.call(updates, key)) {
      seen.add(key);
      return [`${key}=${updates[key]}`];
    }
    return [line];
  });
  for (const [key, value] of Object.entries(updates)) {
    if (!seen.has(key)) {
      lines.push(`${key}=${value}`);
    }
  }
  const compact = lines.filter((line, index) => line.length > 0 || index < lines.length - 1);
  writeFileSync(filePath, `${compact.join("\n").replace(/\n*$/, "")}\n`, "utf8");
}

function relativeEnvPath(value, root) {
  return value.startsWith(`${root}/`) ? value.slice(root.length + 1) : value;
}

function requirePath(value, message, root) {
  return resolvePath(requireString(value, message), root);
}

function requireString(value, message) {
  if (!value?.trim()) {
    throw new Error(message);
  }
  return value.trim();
}

function resolvePath(value, root) {
  return isAbsolute(value) ? value : resolve(root, value);
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function splitCsv(value) {
  return value?.split(",").map((item) => item.trim()).filter(Boolean);
}

function unquoteEnvValue(value) {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  return value;
}

function isRecord(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function usage() {
  return [
    "Usage:",
    "  node scripts/sync-opencode-profile.mjs \\",
    "    --source-config-dir <opencode-config-dir> \\",
    "    --providers <provider>[,<provider>...] \\",
    "    --direct-provider <provider> \\",
    "    [--authority-env <env-file> --authority-env-key <source-key-name>] \\",
    "    [--default-model <provider/model>] \\",
    `    [--target-profile-root ${DEFAULT_VELA_OPENCODE_PROFILE_ROOT}] [--env .env] [--host-config-dir <opencode-config-dir>]`,
    "",
    "  node scripts/sync-opencode-profile.mjs --from-env [--target-profile-root <path>] [--env <path>] [--normalize-remote-http-base-url]",
    "",
    "If --default-model is omitted, the source opencode.json model field is preserved.",
    "If --authority-env is omitted, provider key files are copied from the source OpenCode config directory.",
    "If --authority-env is provided, it explicitly overrides the direct provider key.",
    "--from-env reads VELA_OPENCODE_PROVIDER, VELA_LITELLM_BASE_URL, VELA_LITELLM_API_KEY, VELA_OPENCODE_MODEL, and VELA_OPENCODE_MODELS.",
    "--normalize-remote-http-base-url upgrades non-loopback http:// provider base URLs to https:// for cloud entrypoints that front LiteLLM with TLS redirects.",
    "This is an explicit import/refresh helper. OpenCode still owns provider/model/key config at runtime.",
    "Run `pnpm run opencode:doctor` to inspect the effective Vela-owned OpenCode profile."
  ].join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = parseSyncArgs(process.argv.slice(2));
  if (args.help) {
    console.log(usage());
    process.exit(0);
  }
  const fromEnvPath = resolvePath(args.envPath ?? ".env", projectRoot);
  const fromEnvValues = args.fromEnv && existsSync(fromEnvPath) ? readEnvFile(fromEnvPath) : {};
  const effectiveEnv = { ...process.env, ...fromEnvValues };
  const result = args.fromEnv
    ? configureOpenCodeProfileFromEnv({
        targetProfileRoot: args.targetProfileRoot,
        envPath: fromEnvPath,
        provider: effectiveEnv.VELA_OPENCODE_PROVIDER || providerFromModel(effectiveEnv.VELA_OPENCODE_MODEL),
        baseURL: effectiveEnv.VELA_LITELLM_BASE_URL,
        apiKey: effectiveEnv.VELA_LITELLM_API_KEY,
        defaultModel: effectiveEnv.VELA_OPENCODE_MODEL,
        models: splitCsv(effectiveEnv.VELA_OPENCODE_MODELS),
        normalizeRemoteHttpBaseURL: args.normalizeRemoteHttpBaseURL
      })
    : syncOpenCodeProfile(args);
  console.log(`Synced Vela OpenCode profile: ${result.targetConfigPath}`);
  console.log("Inspect it with: pnpm run opencode:doctor");
}

function providerFromModel(value) {
  if (typeof value !== "string") {
    return undefined;
  }
  const slash = value.indexOf("/");
  return slash > 0 ? value.slice(0, slash) : undefined;
}

export function normalizeProviderBaseURL(value, { normalizeRemoteHttp = false } = {}) {
  const trimmed = requireString(value, "Missing baseURL").replace(/\/+$/, "");
  if (!normalizeRemoteHttp || !trimmed.startsWith("http://")) {
    return trimmed;
  }
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return trimmed;
  }
  if (isLoopbackHost(url.hostname)) {
    return trimmed;
  }
  url.protocol = "https:";
  return url.toString().replace(/\/+$/, "");
}

function isLoopbackHost(hostname) {
  const host = String(hostname ?? "").toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host.startsWith("127.");
}
