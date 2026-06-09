#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildVelaOpenCodeProfileEnv, devRuntimeStatePath, ensureVelaOpenCodeWorkflowProfile } from "./dev-runtime.mjs";
import { DEFAULT_VELA_TASK_WORKTREE_ROOT } from "./vela-paths.mjs";
import {
  formatOpenCodeDataSchemaInspection,
  formatOpenCodeProfileInspection,
  inspectOpenCodeDataSchema,
  inspectOpenCodeProfile,
  repairOpenCodeDataSchema
} from "./opencode-profile.mjs";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

/**
 * @typedef {{
 *   help?: boolean;
 *   json?: boolean;
 *   repairSchema?: boolean;
 *   skipDispose?: boolean;
 *   profileRoot?: string;
 *   configDir?: string;
 *   serverUrl?: string;
 *   worktreeRoot?: string;
 *   directories: string[];
 * }} OpenCodeRefreshArgs
 */

/**
 * @param {string[]} argv
 * @returns {OpenCodeRefreshArgs}
 */
export function parseOpenCodeRefreshArgs(argv) {
  const args = {
    help: false,
    json: false,
    repairSchema: false,
    skipDispose: false,
    directories: []
  };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--help" || token === "-h") {
      args.help = true;
      continue;
    }
    if (token === "--json") {
      args.json = true;
      continue;
    }
    if (token === "--repair-schema") {
      args.repairSchema = true;
      continue;
    }
    if (token === "--skip-dispose") {
      args.skipDispose = true;
      continue;
    }
    if (token === "--profile-root") {
      args.profileRoot = argv[++index];
      continue;
    }
    if (token === "--config-dir") {
      args.configDir = argv[++index];
      continue;
    }
    if (token === "--server-url") {
      args.serverUrl = argv[++index];
      continue;
    }
    if (token === "--worktree-root") {
      args.worktreeRoot = argv[++index];
      continue;
    }
    if (token === "--directory" || token === "--worktree") {
      const directory = argv[++index];
      if (directory) {
        args.directories.push(directory);
      }
    }
  }
  return args;
}

/**
 * @param {{
 *   args?: Partial<OpenCodeRefreshArgs>;
 *   root?: string;
 *   env?: Record<string, string | undefined>;
 *   deps?: {
 *     ensureProfile?: typeof ensureVelaOpenCodeWorkflowProfile;
 *     inspectProfile?: typeof inspectOpenCodeProfile;
 *     inspectDataSchema?: typeof inspectOpenCodeDataSchema;
 *     repairDataSchema?: typeof repairOpenCodeDataSchema;
 *     fetch?: typeof fetch;
 *   };
 * }} [input]
 */
export async function refreshOpenCodeDev(input = {}) {
  const root = input.root ?? projectRoot;
  const env = input.env ?? process.env;
  const args = { directories: [], ...(input.args ?? {}) };
  const profileEnv = {
    ...env,
    ...(args.profileRoot ? { VELA_OPENCODE_PROFILE_ROOT: args.profileRoot } : {})
  };
  const ensureProfile = input.deps?.ensureProfile ?? ensureVelaOpenCodeWorkflowProfile;
  const inspectProfile = input.deps?.inspectProfile ?? inspectOpenCodeProfile;
  const inspectDataSchema = input.deps?.inspectDataSchema ?? inspectOpenCodeDataSchema;
  const repairDataSchema = input.deps?.repairDataSchema ?? repairOpenCodeDataSchema;

  await ensureProfile(profileEnv, root);
  const report = inspectProfile({ root, env: profileEnv, profileRoot: args.profileRoot, configDir: args.configDir });
  let dataSchema = await inspectDataSchema({ root, env: profileEnv, profileRoot: args.profileRoot });
  const schemaRepair = args.repairSchema ? repairDataSchema(dataSchema) : undefined;
  if (schemaRepair?.repaired) {
    dataSchema = await inspectDataSchema({ root, env: profileEnv, profileRoot: args.profileRoot });
  }

  const plan = resolveOpenCodeRefreshPlan({ args, root, env });
  const dispose = args.skipDispose
    ? { skipped: true, serverUrl: plan.serverUrl, directories: plan.directories, results: [] }
    : await disposeOpenCodeInstances({
        serverUrl: plan.serverUrl,
        directories: plan.directories,
        fetch: input.deps?.fetch
      });

  return {
    profile: report,
    dataSchema,
    schemaRepair,
    dispose
  };
}

/**
 * @param {{
 *   args?: Partial<OpenCodeRefreshArgs>;
 *   root?: string;
 *   env?: Record<string, string | undefined>;
 * }} input
 */
export function resolveOpenCodeRefreshPlan(input) {
  const root = input.root ?? projectRoot;
  const env = input.env ?? process.env;
  const args = { directories: [], ...(input.args ?? {}) };
  const state = readDevRuntimeState(root);
  const worktreeRoot = resolvePath(args.worktreeRoot ?? env.VELA_WORKTREE_ROOT ?? DEFAULT_VELA_TASK_WORKTREE_ROOT, root);
  const directories =
    args.directories.length > 0
      ? args.directories.map((directory) => resolvePath(directory, root))
      : discoverWorktreeDirectories(worktreeRoot);
  return {
    serverUrl: args.serverUrl ?? state?.opencodeServerUrl ?? env.VELA_OPENCODE_SERVER_URL ?? "http://127.0.0.1:4096",
    worktreeRoot,
    directories
  };
}

/**
 * @param {string} root
 */
export function readDevRuntimeState(root = projectRoot) {
  const statePath = devRuntimeStatePath(root);
  if (!existsSync(statePath)) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(readFileSync(statePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * @param {string} worktreeRoot
 */
export function discoverWorktreeDirectories(worktreeRoot) {
  if (!existsSync(worktreeRoot)) {
    return [];
  }
  const directWorktrees = readdirSync(worktreeRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(worktreeRoot, entry.name))
    .filter((directory) => basename(directory) !== "worktree");
  const taskRootWorktrees = directWorktrees
    .map((directory) => join(directory, "worktree"))
    .filter((directory) => existsSync(directory));
  return [...directWorktrees.filter((directory) => !existsSync(join(directory, "worktree"))), ...taskRootWorktrees]
    .sort();
}

/**
 * @param {{
 *   serverUrl: string;
 *   directories: string[];
 *   fetch?: typeof fetch;
 * }} input
 */
export async function disposeOpenCodeInstances(input) {
  const fetchImpl = input.fetch ?? fetch;
  const baseUrl = input.serverUrl.replace(/\/+$/, "");
  const results = [];
  for (const directory of input.directories) {
    const url = buildOpenCodeDisposeUrl(baseUrl, directory);
    try {
      const response = await fetchImpl(url, { method: "POST" });
      results.push({
        directory,
        ok: response.ok,
        status: response.status
      });
    } catch (error) {
      results.push({
        directory,
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }
  return {
    skipped: false,
    serverUrl: baseUrl,
    directories: input.directories,
    results
  };
}

/**
 * @param {string} baseUrl
 * @param {string} directory
 */
export function buildOpenCodeDisposeUrl(baseUrl, directory) {
  const url = new URL("/instance/dispose", baseUrl);
  url.searchParams.set("directory", directory);
  return url.href;
}

/**
 * @param {Awaited<ReturnType<typeof refreshOpenCodeDev>>} result
 */
export function formatOpenCodeRefreshResult(result) {
  const lines = [formatOpenCodeProfileInspection(result.profile), "", formatOpenCodeDataSchemaInspection(result.dataSchema), ""];
  if (result.schemaRepair) {
    lines.push(`OpenCode schema repair: ${result.schemaRepair.repaired ? "backed up incompatible DB" : `skipped (${result.schemaRepair.reason})`}`);
    for (const item of result.schemaRepair.moved) {
      lines.push(`  ${item.from} -> ${item.to}`);
    }
    lines.push("");
  }
  if (result.dispose.skipped) {
    lines.push("OpenCode instance dispose: skipped");
    return lines.join("\n");
  }
  lines.push(`OpenCode instance dispose: ${result.dispose.serverUrl}`);
  if (result.dispose.results.length === 0) {
    lines.push("  no worktree instances found");
    return lines.join("\n");
  }
  for (const item of result.dispose.results) {
    lines.push(`  ${item.ok ? "ok" : "failed"} ${item.directory}${item.status ? ` status=${item.status}` : ""}${item.error ? ` error=${item.error}` : ""}`);
  }
  return lines.join("\n");
}

function usage() {
  return [
    "Usage:",
    "  node scripts/opencode-refresh.mjs [--profile-root <path>] [--server-url <url>] [--directory <path>] [--skip-dispose]",
    "",
    "Refreshes the Vela-managed OpenCode profile/plugin files and disposes running task worktree instances.",
    "After dispose, the OpenCode server recreates the instance on the next request with the refreshed profile.",
    "Use --repair-schema to back up an incompatible local OpenCode DB before restarting."
  ].join("\n");
}

function resolvePath(value, root) {
  if (!value) {
    return undefined;
  }
  return isAbsolute(value) ? value : resolve(root, value);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = parseOpenCodeRefreshArgs(process.argv.slice(2));
  if (args.help) {
    console.log(usage());
    process.exit(0);
  }
  refreshOpenCodeDev({ args, root: projectRoot, env: buildVelaOpenCodeProfileEnv(process.env, projectRoot) })
    .then((result) => {
      if (args.json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }
      console.log(formatOpenCodeRefreshResult(result));
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
