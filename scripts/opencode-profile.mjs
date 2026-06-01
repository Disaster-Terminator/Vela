#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ensureVelaOpenCodeWorkflowProfile } from "./dev-runtime.mjs";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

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
  const profileRoot = resolvePath(input.profileRoot ?? env.VELA_OPENCODE_PROFILE_ROOT ?? ".vela/opencode", root);
  const configDir = resolvePath(input.configDir, root) ?? join(profileRoot, "xdg/config/opencode");
  const configPath = join(configDir, "opencode.json");
  const rootConfigPath = join(root, "opencode.json");
  const rootConfigExists = existsSync(rootConfigPath);

  if (!existsSync(configPath)) {
    return {
      rootConfigPath,
      rootConfigExists,
      profileRoot,
      configDir,
      configPath,
      exists: false,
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
    `configExists: ${report.exists ? "yes" : "no"}`
  ];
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
    "  node scripts/opencode-profile.mjs [--profile-root <path>] [--config-dir <path>]",
    "",
    "Prints the effective Vela-owned OpenCode profile paths, providers, models, and key fingerprints.",
    "Secret values are never printed."
  ].join("\n");
}

function parseArgs(argv) {
  const valueAfter = (flag) => {
    const index = argv.indexOf(flag);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  return {
    help: argv.includes("--help") || argv.includes("-h"),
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
  ensureVelaOpenCodeWorkflowProfile({ ...process.env, ...(args.profileRoot ? { VELA_OPENCODE_PROFILE_ROOT: args.profileRoot } : {}) }, projectRoot)
    .then(() => {
      console.log(formatOpenCodeProfileInspection(inspectOpenCodeProfile(args)));
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
