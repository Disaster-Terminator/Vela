import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { EventEmitter } from "node:events";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  assertLoopbackPortAvailable,
  assertOpenCodeDataSchemaCompatible,
  buildApiDevProcess,
  buildOpenCodeAppDevProcess,
  buildOpenCodeAppDevEnv,
  buildRuntimeDevEnv,
  buildWebDevProcess,
  buildWebDevEnv,
  devRuntimeStatePath,
  ensureVelaOpenCodeWorkflowProfile,
  ensureLoopbackPortAvailableForDev,
  ensureOpenCodeServer,
  findAvailableLoopbackPort,
  loadLocalDevEnv,
  openCodeServerCommandCandidates,
  parseDevRuntimeArgs,
  shouldExposeOpenCodeApp,
  shouldStartOpenCodeApp,
  stopVelaDevRuntime,
  stopRecordedDevRuntime,
  isVelaDevProcessMetadata,
  waitForVelaApiReadiness
} from "../../../scripts/dev-runtime.mjs";
import {
  diagnoseOpenCodeSessionMessageColumns,
  formatOpenCodeDataSchemaInspection,
  repairOpenCodeDataSchema,
  inspectOpenCodeProfile,
  inspectDevRuntimeProfileBinding,
  formatOpenCodeProfileInspection
} from "../../../scripts/opencode-profile.mjs";
import {
  buildOpenCodeDisposeUrl,
  parseOpenCodeRefreshArgs,
  refreshOpenCodeDev,
  resolveOpenCodeRefreshPlan
} from "../../../scripts/opencode-refresh.mjs";
import { buildProfileConfig, configureOpenCodeProfileFromEnv, normalizeProviderBaseURL, syncOpenCodeProfile } from "../../../scripts/sync-opencode-profile.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

const compatibleOpenCodeDataSchema = async () => ({
  dbPath: "/tmp/opencode.db",
  exists: false,
  compatible: true,
  issues: []
});

function openCodeReadyResponse(url, toolIds = ["question", "bash", "read", "write"]) {
  const pathname = new URL(String(url)).pathname;
  if (pathname === "/session/status") {
    return new Response("{}", { status: 200 });
  }
  if (pathname === "/experimental/tool/ids") {
    return new Response(JSON.stringify(toolIds), { status: 200 });
  }
  return undefined;
}

describe("runtime dev launcher", () => {
  it("parses explicit runtime dev arguments", () => {
    expect(
      parseDevRuntimeArgs([
        "--repo",
        "../conduit",
        "--opencode",
        "http://127.0.0.1:4096",
        "--port",
        "8788",
        "--web",
        "--web-port",
        "5174",
        "--opencode-app",
        "../opencode",
        "--opencode-app-port",
        "5175",
        "--opencode-shell-chrome",
        "--fixed",
        "--stop",
        "--prepare",
        "npm install --ignore-scripts"
      ])
    ).toMatchObject({
      repo: "../conduit",
      opencode: "http://127.0.0.1:4096",
      port: "8788",
      web: true,
      webPort: "5174",
      opencodeApp: "../opencode",
      opencodeAppPort: "5175",
      opencodeShellChrome: true,
      fixed: true,
      stop: true,
      prepare: "npm install --ignore-scripts"
    });
  });

  it("stops the previously recorded dev runtime instead of leaving stale children behind", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-state-"));
    mkdirSync(join(root, ".vela/runtime"), { recursive: true });
    writeFileSync(
      devRuntimeStatePath(root),
      JSON.stringify({
        schemaVersion: 1,
        parentPid: 111,
        children: [{ pid: 222 }, { pid: 333 }]
      })
    );

    const killed = [];
    const result = stopRecordedDevRuntime(root, {
      isOwnedProcess: () => true,
      kill: (pid, signal) => {
        killed.push({ pid, signal });
      }
    });

    const expectedPids = process.platform === "win32" ? [333, 222, 111] : [-333, -222, -111];
    expect(killed).toEqual(expectedPids.map((pid) => ({ pid, signal: "SIGTERM" })));
    expect(result).toMatchObject({ missing: false });
    expect(result.stopped.map((entry) => entry.pid)).toEqual([333, 222, 111]);
  });

  it("does not stop recorded pids that no longer look Vela-owned", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-state-unowned-"));
    mkdirSync(join(root, ".vela/runtime"), { recursive: true });
    writeFileSync(devRuntimeStatePath(root), JSON.stringify({ schemaVersion: 1, parentPid: 111, children: [{ pid: 222 }] }));

    const killed = [];
    const result = stopRecordedDevRuntime(root, {
      isOwnedProcess: () => false,
      kill: (pid, signal) => {
        killed.push({ pid, signal });
      }
    });

    expect(killed).toEqual([]);
    expect(result.skipped.map((entry) => entry.pid)).toEqual([222, 111]);
  });

  it("stops Vela-owned orphan listeners even when no runtime state was recorded", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-orphans-"));
    const killed = [];
    const result = stopVelaDevRuntime(root, {
      listenerPids: () => [111, 222],
      isOwnedProcess: (pid) => pid === 111,
      kill: (pid, signal) => {
        killed.push({ pid, signal });
      }
    });

    const expectedPid = process.platform === "win32" ? 111 : -111;
    expect(killed).toEqual([{ pid: expectedPid, signal: "SIGTERM" }]);
    expect(result.recorded.missing).toBe(true);
    expect(result.orphans.stopped.map((entry) => entry.pid)).toEqual([111]);
    expect(result.orphans.skipped.map((entry) => entry.pid)).toEqual([222]);
  });

  it("recognizes the dev-runtime parent process even when child-only profile env is absent", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-parent-owned-"));

    expect(
      isVelaDevProcessMetadata(
        {
          environ: "",
          cmdline: "node\0scripts/dev-runtime.mjs\0--web",
          cwd: root
        },
        root
      )
    ).toBe(true);
  });

  it("builds runtime-required API env without hardcoding a machine path", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-"));
    const repo = join(root, "conduit");
    mkdirSync(repo);

    const env = buildRuntimeDevEnv(
      {
        repo,
        opencode: "http://127.0.0.1:4096",
        port: "8788"
      },
      {},
      root
    );

    expect(env).toMatchObject({
      VELA_PROJECT_ROOT: root,
      VELA_REQUIRE_RUNTIME: "1",
      VELA_RUNTIME_ROOT: join(root, ".vela/runtime"),
      VELA_DATABASE_PATH: join(root, ".vela/runtime/dev-8788.db"),
      VELA_ACTIVE_DATABASE_PATH: join(root, ".vela/runtime/dev-8788.db"),
      VELA_SANDBOX_REPO_PATH: repo,
      VELA_WORKTREE_ROOT: join(root, ".vela-worktrees"),
      VELA_TASK_ARTIFACT_ROOT: join(root, ".vela"),
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4096",
      VELA_API_PORT: "8788",
      VELA_API_PUBLIC_URL: "http://127.0.0.1:8788"
    });
    expect(existsSync(join(root, ".vela-worktrees"))).toBe(true);
    expect(existsSync(join(root, ".vela"))).toBe(true);
    expect(existsSync(join(root, ".opencode/vela"))).toBe(true);
  });

  it("does not invent loopback public URLs in cloud runtime mode", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-cloud-"));
    const repo = join(root, "conduit");
    mkdirSync(repo);

    const env = buildRuntimeDevEnv(
      {
        repo,
        port: "8788"
      },
      {
        VELA_RUNTIME_MODE: "cloud-single-tenant"
      },
      root
    );

    expect(env.VELA_RUNTIME_MODE).toBe("cloud-single-tenant");
    expect(env).not.toHaveProperty("VELA_API_PUBLIC_URL");
    expect(env).not.toHaveProperty("VELA_OPENCODE_SERVER_URL");
  });

  it("isolates Vela-managed OpenCode profile state under the project", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-profile-"));
    const repo = join(root, "conduit");
    mkdirSync(repo);

    const env = buildRuntimeDevEnv(
      {
        repo
      },
      {},
      root
    );

    expect(env).toMatchObject({
      VELA_OPENCODE_PROFILE_ROOT: join(root, ".opencode/vela"),
      XDG_CONFIG_HOME: join(root, ".opencode/vela/xdg/config"),
      XDG_DATA_HOME: join(root, ".opencode/vela/xdg/data"),
      XDG_STATE_HOME: join(root, ".opencode/vela/xdg/state"),
      XDG_CACHE_HOME: join(root, ".opencode/vela/xdg/cache"),
      OPENCODE_CONFIG_DIR: join(root, ".opencode/vela/xdg/config/opencode"),
      OPENCODE_DISABLE_PROJECT_CONFIG: "true",
      OPENCODE_DISABLE_CLAUDE_CODE_PROMPT: "true",
      OPENCODE_DISABLE_EXTERNAL_SKILLS: "true",
      OPENCODE_ENABLE_QUESTION_TOOL: "true"
    });
    expect(JSON.stringify(env)).not.toContain("/home/example/gateway/litellm/.env");
    expect(JSON.stringify(env)).not.toContain("UPSTREAM_API_KEY");
  });

  it("does not force task-root layout onto an explicit worktree root", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-legacy-worktrees-"));
    const repo = join(root, "conduit");
    mkdirSync(repo);

    const env = buildRuntimeDevEnv(
      {
        repo,
        worktrees: ".custom-worktrees"
      },
      {},
      root
    );

    expect(env).toMatchObject({
      VELA_WORKTREE_ROOT: join(root, ".custom-worktrees")
    });
    expect(env.VELA_WORKTREE_LAYOUT).toBeUndefined();
    expect(existsSync(join(root, ".custom-worktrees"))).toBe(true);
  });

  it("allows explicit task-root layout for custom worktree roots", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-custom-worktrees-"));
    const repo = join(root, "conduit");
    mkdirSync(repo);

    const env = buildRuntimeDevEnv(
      {
        repo,
        worktrees: ".vela/custom-tasks"
      },
      { VELA_WORKTREE_LAYOUT: "task-root" },
      root
    );

    expect(env).toMatchObject({
      VELA_WORKTREE_ROOT: join(root, ".vela/custom-tasks"),
      VELA_WORKTREE_LAYOUT: "task-root"
    });
    expect(existsSync(join(root, ".vela/custom-tasks"))).toBe(true);
  });

  it("bootstraps a Vela-owned OpenCode profile without persisting source secret names", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-profile-sync-"));
    const sourceConfigDir = join(root, "source-opencode");
    const targetProfileRoot = join(root, ".opencode/vela");
    const authorityEnv = join(root, "authority.env");
    const envPath = join(root, ".env");
    mkdirSync(sourceConfigDir, { recursive: true });
    writeFileSync(
      join(sourceConfigDir, "opencode.json"),
      JSON.stringify({
        $schema: "https://opencode.ai/config.json",
        model: "metered/fast-model",
        provider: {
          metered: {
            name: "Metered",
            options: { apiKey: "{file:.metered_key}" },
            models: { "fast-model": { name: "Fast Model" } }
          },
          direct: {
            name: "Direct",
            options: { apiKey: "{file:.direct_key}" },
            models: { "fallback-model": { name: "Fallback Model" } }
          },
          unrelated: {
            name: "Unrelated"
          }
        }
      })
    );
    writeFileSync(join(sourceConfigDir, ".metered_key"), "metered-secret\n");
    writeFileSync(authorityEnv, "ROTATED_SOURCE_KEY=direct-secret\n");

    const result = syncOpenCodeProfile({
      root,
      sourceConfigDir,
      authorityEnv,
      authorityEnvKey: "ROTATED_SOURCE_KEY",
      targetProfileRoot,
      envPath,
      providers: ["metered", "direct"],
      directProvider: "direct",
      defaultModel: "metered/fast-model"
    });

    const config = JSON.parse(readFileSync(result.targetConfigPath, "utf8"));
    expect(Object.keys(config.provider)).toEqual(["metered", "direct"]);
    expect(config.model).toBe("metered/fast-model");
    expect(readFileSync(join(targetProfileRoot, "xdg/config/opencode/.metered_key"), "utf8")).toBe("metered-secret\n");
    expect(readFileSync(join(targetProfileRoot, "xdg/config/opencode/.direct_key"), "utf8")).toBe("direct-secret\n");
    expect(readFileSync(envPath, "utf8")).toContain("VELA_OPENCODE_PROFILE_ROOT=.opencode/vela");
    expect(readFileSync(envPath, "utf8")).not.toContain("VELA_OPENCODE_MODEL=");
    expect(readFileSync(envPath, "utf8")).not.toContain("VELA_OPENCODE_FALLBACK_MODEL=");
    expect(JSON.stringify(config)).not.toContain("ROTATED_SOURCE_KEY");
    expect(JSON.stringify(config)).not.toContain(authorityEnv);
  });

  it("preserves the source OpenCode config model when syncing a profile without an explicit override", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-profile-sync-source-model-"));
    const sourceConfigDir = join(root, "source-opencode");
    const targetProfileRoot = join(root, ".opencode/vela");
    const authorityEnv = join(root, "authority.env");
    mkdirSync(sourceConfigDir, { recursive: true });
    writeFileSync(
      join(sourceConfigDir, "opencode.json"),
      JSON.stringify({
        provider: {
          metered: {
            name: "Metered",
            options: { apiKey: "{file:.metered_key}" },
            models: { "profile-model": { name: "Profile Model" } }
          }
        },
        model: "metered/profile-model"
      })
    );
    writeFileSync(authorityEnv, "ROTATED_SOURCE_KEY=profile-secret\n");

    const result = syncOpenCodeProfile({
      root,
      sourceConfigDir,
      authorityEnv,
      authorityEnvKey: "ROTATED_SOURCE_KEY",
      targetProfileRoot,
      providers: ["metered"],
      directProvider: "metered"
    });

    const config = JSON.parse(readFileSync(result.targetConfigPath, "utf8"));
    expect(config.model).toBe("metered/profile-model");
  });

  it("copies the direct provider key from the source OpenCode profile when no authority env is provided", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-profile-sync-source-key-"));
    const sourceConfigDir = join(root, "source-opencode");
    const targetProfileRoot = join(root, ".opencode/vela");
    const hostConfigDir = join(root, "host-opencode");
    mkdirSync(sourceConfigDir, { recursive: true });
    mkdirSync(hostConfigDir, { recursive: true });
    writeFileSync(
      join(sourceConfigDir, "opencode.json"),
      JSON.stringify({
        model: "metered/fast-model",
        provider: {
          "metered": {
            name: "Metered",
            options: { apiKey: "{file:.litellm_api_key}" },
            models: { "fast-model": { name: "fast-model" } }
          }
        }
      })
    );
    writeFileSync(join(sourceConfigDir, ".litellm_api_key"), "source-profile-secret\n");

    const result = syncOpenCodeProfile({
      root,
      sourceConfigDir,
      targetProfileRoot,
      hostConfigDir,
      providers: ["metered"],
      directProvider: "metered"
    });

    const config = JSON.parse(readFileSync(result.targetConfigPath, "utf8"));
    expect(config.model).toBe("metered/fast-model");
    expect(readFileSync(join(targetProfileRoot, "xdg/config/opencode/.litellm_api_key"), "utf8")).toBe("source-profile-secret\n");
    expect(readFileSync(join(hostConfigDir, ".litellm_api_key"), "utf8")).toBe("source-profile-secret\n");
  });

  it("adds an explicit imported default model to the provider model map", () => {
    const config = buildProfileConfig(
      {
        provider: {
          "metered": {
            name: "Metered",
            options: { apiKey: "{file:.litellm_api_key}", baseURL: "http://localhost:4010/v1" },
            models: {
              deep: { name: "deep" }
            }
          }
        }
      },
      ["metered"],
      "metered/fast-model"
    );

    expect(config.model).toBe("metered/fast-model");
    expect(config.provider["metered"].models.deep.name).toBe("deep");
    expect(config.provider["metered"].models["fast-model"]).toEqual({
      name: "fast-model"
    });
  });

  it("builds the Vela OpenCode profile directly from runtime environment", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-profile-env-"));
    const targetProfileRoot = join(root, ".opencode/vela");
    const envPath = join(root, ".env");

    const result = configureOpenCodeProfileFromEnv({
      root,
      targetProfileRoot,
      envPath,
      provider: "test-provider",
      baseURL: "http://127.0.0.1:4010/v1",
      apiKey: "cloud-secret",
      defaultModel: "test-provider/fast-model",
      models: ["fast-model", "deep", "intentmux"]
    });

    const config = JSON.parse(readFileSync(result.targetConfigPath, "utf8"));
    expect(config.model).toBe("test-provider/fast-model");
    expect(config.provider["test-provider"].options).toMatchObject({
      baseURL: "http://127.0.0.1:4010/v1",
      apiKey: "{file:.litellm_api_key}"
    });
    expect(Object.keys(config.provider["test-provider"].models)).toEqual([
      "fast-model",
      "deep",
      "intentmux"
    ]);
    expect(config.agent["vela-pilot"].mode).toBe("primary");
    expect(config.plugin).toContain("./plugins/vela-workflow.mjs");
    expect(readFileSync(join(targetProfileRoot, "xdg/config/opencode/.litellm_api_key"), "utf8")).toBe("cloud-secret\n");
    expect(readFileSync(envPath, "utf8")).toContain("VELA_OPENCODE_PROFILE_ROOT=.opencode/vela");
    expect(JSON.stringify(config)).not.toContain("cloud-secret");
  });

  it("normalizes only remote http provider base URLs when the cloud entrypoint requests it", () => {
    expect(normalizeProviderBaseURL("http://127.0.0.1:4010/v1/", { normalizeRemoteHttp: true })).toBe("http://127.0.0.1:4010/v1");
    expect(normalizeProviderBaseURL("http://localhost:4010/v1", { normalizeRemoteHttp: true })).toBe("http://localhost:4010/v1");
    expect(normalizeProviderBaseURL("https://llm.example.com/v1/", { normalizeRemoteHttp: true })).toBe("https://llm.example.com/v1");
    expect(normalizeProviderBaseURL("http://llm.example.com/v1/", { normalizeRemoteHttp: true })).toBe("https://llm.example.com/v1");

    const root = mkdtempSync(join(tmpdir(), "vela-runtime-cloud-profile-env-"));
    const targetProfileRoot = join(root, "opencode-profile");
    const result = configureOpenCodeProfileFromEnv({
      root,
      targetProfileRoot,
      provider: "test-provider",
      baseURL: "http://llm.example.com/v1/",
      apiKey: "cloud-secret",
      defaultModel: "test-provider/fast-model",
      models: ["fast-model"],
      normalizeRemoteHttpBaseURL: true
    });

    const config = JSON.parse(readFileSync(result.targetConfigPath, "utf8"));
    expect(config.provider["test-provider"].options.baseURL).toBe("https://llm.example.com/v1");
  });

  it("keeps cloud entrypoint on the shared OpenCode profile generator", () => {
    const script = readFileSync(join(projectRoot, "deploy/cloud/start-vela-cloud.sh"), "utf8");
    expect(script).toContain("scripts/sync-opencode-profile.mjs");
    expect(script).toContain("--normalize-remote-http-base-url");
    expect(script).not.toContain("OPENCODE_CONFIG_PATH");
    expect(script).not.toContain("fs.writeFileSync(process.env.OPENCODE_CONFIG_PATH");
    expect(script).not.toContain("Disaster-Terminator");
    expect(script).not.toContain("raystorm.me");
    expect(script).not.toContain("deepseek-v4-flash");
  });

  it("loads .env when syncing the OpenCode profile from runtime environment", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-profile-cli-env-"));
    const profileRoot = join(root, ".opencode/vela");
    const envPath = join(root, ".env");
    writeFileSync(
      envPath,
      [
        "VELA_OPENCODE_PROVIDER=test-provider",
        "VELA_LITELLM_BASE_URL=http://127.0.0.1:4010/v1",
        "VELA_LITELLM_API_KEY=env-file-secret",
        "VELA_OPENCODE_MODEL=test-provider/fast-model",
        "VELA_OPENCODE_MODELS=fast-model,deep"
      ].join("\n")
    );

    const result = spawnSync(
      process.execPath,
      [
        join(projectRoot, "scripts/sync-opencode-profile.mjs"),
        "--from-env",
        "--target-profile-root",
        profileRoot,
        "--env",
        envPath
      ],
      {
        cwd: projectRoot,
        env: { ...process.env, VELA_OPENCODE_MODEL: "test-provider/wrong-inherited-model" },
        encoding: "utf8"
      }
    );

    expect(result.status).toBe(0);
    const config = JSON.parse(readFileSync(join(profileRoot, "xdg/config/opencode/opencode.json"), "utf8"));
    expect(config.model).toBe("test-provider/fast-model");
    expect(config.provider["test-provider"].models).toHaveProperty("deep");
    expect(readFileSync(join(profileRoot, "xdg/config/opencode/.litellm_api_key"), "utf8")).toBe("env-file-secret\n");
    expect(readFileSync(envPath, "utf8")).toContain("VELA_OPENCODE_MODEL=test-provider/fast-model");
  });

  it("requires an explicit model when syncing the OpenCode profile from env", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-profile-cli-env-missing-model-"));
    const envPath = join(root, ".env");
    writeFileSync(
      envPath,
      [
        "VELA_OPENCODE_PROVIDER=test-provider",
        "VELA_LITELLM_BASE_URL=http://127.0.0.1:4010/v1",
        "VELA_LITELLM_API_KEY=env-file-secret"
      ].join("\n")
    );

    const result = spawnSync(
      process.execPath,
      [join(projectRoot, "scripts/sync-opencode-profile.mjs"), "--from-env", "--env", envPath],
      {
        cwd: projectRoot,
        env: { ...process.env, VELA_OPENCODE_MODEL: "" },
        encoding: "utf8"
      }
    );

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Missing defaultModel");
  });

  it("rejects imported OpenCode key file references that escape the config directory", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-profile-sync-escape-"));
    const sourceConfigDir = join(root, "source-opencode");
    const targetProfileRoot = join(root, ".opencode/vela");
    const authorityEnv = join(root, "authority.env");
    mkdirSync(sourceConfigDir, { recursive: true });
    writeFileSync(
      join(sourceConfigDir, "opencode.json"),
      JSON.stringify({
        provider: {
          metered: {
            name: "Metered",
            options: { apiKey: "{file:../escaped_key}" },
            models: { "fast-model": { name: "Fast Model" } }
          }
        }
      })
    );
    writeFileSync(authorityEnv, "ROTATED_SOURCE_KEY=direct-secret\n");

    expect(() =>
      syncOpenCodeProfile({
        root,
        sourceConfigDir,
        authorityEnv,
        authorityEnvKey: "ROTATED_SOURCE_KEY",
        targetProfileRoot,
        providers: ["metered"],
        directProvider: "metered",
        defaultModel: "metered/fast-model"
      })
    ).toThrow(/must stay inside OpenCode config directory/);
  });

  it("inspects an OpenCode profile without exposing secret contents", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-profile-doctor-"));
    const configDir = join(root, ".opencode/vela/xdg/config/opencode");
    mkdirSync(configDir, { recursive: true });
    writeFileSync(
      join(configDir, "opencode.json"),
      JSON.stringify({
        $schema: "https://opencode.ai/config.json",
        model: "metered/fast-model",
        provider: {
          metered: {
            name: "Metered",
            options: {
              apiKey: "{file:.metered_key}",
              baseURL: "http://localhost:4010/v1"
            },
            models: {
              "fast-model": { name: "Fast Model" }
            }
          },
          envmetered: {
            name: "Env Metered",
            env: ["METERED_API_KEY"],
            options: {
              apiKey: "{env:METERED_API_KEY}",
              baseURL: "https://example.test/v1"
            },
            models: {
              "env-model": { name: "Env Model" }
            }
          }
        }
      })
    );
    writeFileSync(join(configDir, ".metered_key"), "metered-secret\n");

    const report = inspectOpenCodeProfile({
      root,
      env: {
        VELA_OPENCODE_MODEL: "metered/fast-model",
        VELA_OPENCODE_FALLBACK_MODEL: "volcano/legacy-fallback-model"
      }
    });
    const rendered = formatOpenCodeProfileInspection(report);

    expect(report.configDir).toBe(configDir);
    expect(report.configModel).toBe("metered/fast-model");
    expect(report.envModelOverride).toBe("metered/fast-model");
    expect(report.deprecatedFallbackModel).toBe("volcano/legacy-fallback-model");
    expect(report.providers).toEqual([
      expect.objectContaining({
        id: "metered",
        name: "Metered",
        baseURL: "http://localhost:4010/v1",
        apiKeyRef: "{file:.metered_key}",
        keyFile: ".metered_key",
        keyExists: true,
        keyBytes: 14,
        keyTail: "cret",
        models: ["fast-model"]
      }),
      expect.objectContaining({
        id: "envmetered",
        name: "Env Metered",
        apiKeyRef: "{env:METERED_API_KEY}",
        envRefs: ["METERED_API_KEY"],
        models: ["env-model"]
      })
    ]);
    expect(rendered).toContain("provider metered");
    expect(rendered).toContain("configModel: metered/fast-model");
    expect(rendered).toContain("envModelOverride: metered/fast-model");
    expect(rendered).toContain("deprecatedFallbackModel: volcano/legacy-fallback-model (ignored)");
    expect(rendered).toContain("browserModelSelection: legacy entries without modelSource=user are ignored as model overrides");
    expect(rendered).toContain(`rootConfigPath: ${join(root, "opencode.json")}`);
    expect(rendered).toContain("rootConfigExists: no");
    expect(rendered).toContain("sha256=");
    expect(rendered).toContain("tail=cret");
    expect(rendered).not.toContain("metered-secret");
  });

  it("reports when the recorded dev runtime points at a stale OpenCode profile", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-profile-drift-"));
    mkdirSync(join(root, ".vela/runtime"), { recursive: true });
    writeFileSync(
      devRuntimeStatePath(root),
      JSON.stringify({
        schemaVersion: 1,
        parentPid: 999999,
        opencodeProfileRoot: join(root, ".vela/opencode"),
        children: []
      })
    );

    const profileRoot = join(root, ".opencode/vela");
    const binding = inspectDevRuntimeProfileBinding({ root, expectedProfileRoot: profileRoot });
    const rendered = formatOpenCodeProfileInspection({
      rootConfigPath: join(root, "opencode.json"),
      rootConfigExists: false,
      profileRoot,
      configDir: join(profileRoot, "xdg/config/opencode"),
      configPath: join(profileRoot, "xdg/config/opencode/opencode.json"),
      exists: false,
      configModel: undefined,
      envModelOverride: undefined,
      deprecatedFallbackModel: undefined,
      browserModelSelectionRisk: "test",
      devRuntime: binding,
      providers: []
    });

    expect(binding.matchesExpected).toBe(false);
    expect(rendered).toContain(`stateProfileRoot: ${join(root, ".vela/opencode")}`);
    expect(rendered).toContain("profileMatchesCurrentConfig: no");
    expect(rendered).toContain("warning: running dev runtime may still use a stale OpenCode profile");
  });

  it("keeps root OpenCode project config out of the Vela-managed profile", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-root-opencode-"));
    const profileRoot = join(root, ".opencode/vela");
    const configDir = join(profileRoot, "xdg/config/opencode");
    mkdirSync(join(root, "opencode/agents"), { recursive: true });
    mkdirSync(join(root, "opencode/commands"), { recursive: true });
    mkdirSync(join(root, "opencode/plugins"), { recursive: true });
    mkdirSync(configDir, { recursive: true });
    writeFileSync(
      join(configDir, "opencode.json"),
      JSON.stringify({
        agent: {
          "vela-build": {
            mode: "primary",
            prompt: "{file:./agents/vela-build.md}"
          }
        },
        command: {
          "build-plan": {
            agent: "vela-build",
            template: "{file:./commands/build-plan.md}"
          }
        },
        plugin: [
          "./plugins/vela-workflow.mjs",
          "./plugins/vela-workflow.pilot-question-env-scope-gate-2026-06-06.mjs",
          "./plugins/vela-workflow.pilot-tdd-gate-2026-06-06.mjs",
          "./plugins/custom-audit.mjs"
        ]
      })
    );
    mkdirSync(join(configDir, "agents"), { recursive: true });
    mkdirSync(join(configDir, "commands"), { recursive: true });
    mkdirSync(join(configDir, "skills"), { recursive: true });
    mkdirSync(join(configDir, "plugins"), { recursive: true });
    mkdirSync(join(configDir, "opencode/commands"), { recursive: true });
    mkdirSync(join(configDir, "opencode/agents"), { recursive: true });
    writeFileSync(join(configDir, "agents/vela-build.md"), "legacy builder\n");
    writeFileSync(join(configDir, "commands/build-plan.md"), "legacy command\n");
    writeFileSync(join(configDir, "skills/vela-task-routing.md"), "legacy routing skill\n");
    writeFileSync(join(configDir, "skills/vela-step-discipline.md"), "legacy step skill\n");
    writeFileSync(join(configDir, "skills/vela-pr-draft.md"), "legacy pr skill\n");
    writeFileSync(join(configDir, "skills/vela-code-change.md"), "legacy code skill\n");
    writeFileSync(join(configDir, "skills/vela-debugging.md"), "legacy debugging skill\n");
    writeFileSync(join(configDir, "skills/vela-frontend-change.md"), "legacy frontend skill\n");
    writeFileSync(join(configDir, "skills/vela-tdd.md"), "legacy tdd skill\n");
    writeFileSync(join(configDir, "skills/vela-verification.md"), "legacy verification skill\n");
    writeFileSync(join(configDir, "plugins/vela-workflow.pilot-tdd-gate-2026-06-06.mjs"), "legacy plugin\n");
    writeFileSync(join(configDir, "plugins/vela-workflow.pilot-question-env-scope-2026-06-06.mjs"), "legacy plugin\n");
    writeFileSync(join(configDir, "opencode/commands/build-plan.md"), "legacy nested command\n");
    writeFileSync(join(configDir, "opencode/agents/vela-build.md"), "legacy nested agent\n");
    writeFileSync(
      join(root, "opencode.json"),
      JSON.stringify(
        {
          $schema: "https://opencode.ai/config.json",
          agent: {
            "custom-plan": {
              mode: "primary",
              prompt: "{file:./opencode/agents/custom-plan.md}"
            }
          },
          command: {
            "custom-build": {
              agent: "custom-plan",
              template: "{file:./opencode/commands/custom-build.md}"
            }
          },
          plugin: ["./opencode/plugins/custom-workflow.mjs"]
        },
        null,
        2
      )
    );
    writeFileSync(join(root, "opencode/agents/custom-plan.md"), "custom planner prompt\n");
    writeFileSync(join(root, "opencode/commands/custom-build.md"), "custom command\n");
    writeFileSync(join(root, "opencode/plugins/custom-workflow.mjs"), "export default async () => ({})\n");

    const env = await ensureVelaOpenCodeWorkflowProfile({ VELA_OPENCODE_PROFILE_ROOT: profileRoot }, root);
    const config = JSON.parse(readFileSync(join(env.OPENCODE_CONFIG_DIR, "opencode.json"), "utf8"));

    expect(config.model).toBeUndefined();
    expect(config.agent["custom-plan"]).toBeUndefined();
    expect(config.agent["vela-build"]).toBeUndefined();
    expect(config.command["custom-build"]).toBeUndefined();
    expect(config.agent["vela-plan"].prompt).toBe("{file:./agents/vela-plan.md}");
    expect(config.command?.["build-plan"]).toBeUndefined();
    expect(config.plugin).toEqual([
      "./plugins/custom-audit.mjs",
      "./plugins/vela-workflow.mjs"
    ]);
    expect(readFileSync(join(configDir, "agents/vela-plan.md"), "utf8")).toContain("# Vela Planner");
    expect(existsSync(join(configDir, "agents/vela-build.md"))).toBe(false);
    expect(existsSync(join(configDir, "commands/build-plan.md"))).toBe(false);
    expect(existsSync(join(configDir, "skills/vela-task-routing.md"))).toBe(false);
    expect(existsSync(join(configDir, "skills/vela-step-discipline.md"))).toBe(false);
    expect(existsSync(join(configDir, "skills/vela-pr-draft.md"))).toBe(false);
    expect(existsSync(join(configDir, "skills/vela-code-change.md"))).toBe(false);
    expect(existsSync(join(configDir, "skills/vela-debugging.md"))).toBe(false);
    expect(existsSync(join(configDir, "skills/vela-frontend-change.md"))).toBe(false);
    expect(existsSync(join(configDir, "skills/vela-tdd.md"))).toBe(false);
    expect(existsSync(join(configDir, "skills/vela-verification.md"))).toBe(false);
    expect(existsSync(join(configDir, "plugins/vela-workflow.pilot-tdd-gate-2026-06-06.mjs"))).toBe(false);
    expect(existsSync(join(configDir, "plugins/vela-workflow.pilot-question-env-scope-2026-06-06.mjs"))).toBe(false);
    expect(existsSync(join(configDir, "opencode"))).toBe(false);
    expect(existsSync(join(configDir, "plugins/vela-workflow.mjs"))).toBe(true);
    const usingSuperpowersSkill = readFileSync(join(configDir, "skills/superpowers/using-superpowers/SKILL.md"), "utf8");
    expect(usingSuperpowersSkill).toContain("name: using-superpowers");
    expect(usingSuperpowersSkill).toContain("# Vela 阶段方法索引");
    expect(usingSuperpowersSkill).toContain("不要默认加载完整方法链路");
  });

  it("projects delivery skills into the Vela-managed OpenCode skill directory", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-custom-skills-"));
    const profileRoot = join(root, ".opencode/vela");
    const configDir = join(profileRoot, "xdg/config/opencode");
    const deliverySkillRoot = join(root, "delivery-skills");
    mkdirSync(join(configDir, "skills/vela-custom/old-skill"), { recursive: true });
    mkdirSync(deliverySkillRoot, { recursive: true });
    writeFileSync(join(configDir, "skills/vela-custom/old-skill/SKILL.md"), "stale skill\n");
    writeFileSync(
      join(deliverySkillRoot, "tag-counts.md"),
      [
        "# 列表数据排序截断计数展示模式",
        "",
        "当任务要求列表按聚合指标排序、展示 Top N 并显示计数时，先抽出纯函数覆盖排序和截断边界。",
        "",
        "## 步骤",
        "",
        "- 先写可跟踪测试文件。",
        "- 再实现聚合查询和前端展示。"
      ].join("\n")
    );
    writeFileSync(
      join(deliverySkillRoot, "Skill-Proposal-列表数据排序-截断-计数展示模式.md"),
      "# 中文文件名 Skill\n\n当任务涉及中文命名沉淀资产时，投影 slug 也必须保持唯一。"
    );

    const env = await ensureVelaOpenCodeWorkflowProfile(
      { VELA_OPENCODE_PROFILE_ROOT: profileRoot, VELA_DELIVERY_SKILL_ROOT: deliverySkillRoot },
      root
    );
    const projected = readFileSync(join(env.OPENCODE_CONFIG_DIR, "skills/vela-custom/tag-counts/SKILL.md"), "utf8");

    expect(projected).toContain("name: vela-custom-tag-counts");
    expect(projected).toContain("description: ");
    expect(projected).toContain("仅当当前任务与这个 Vela 沉淀模式实质相似时使用");
    expect(projected).toContain("# 列表数据排序截断计数展示模式");
    const customSkillFiles = readdirSync(join(env.OPENCODE_CONFIG_DIR, "skills/vela-custom"));
    expect(customSkillFiles).toContain("tag-counts");
    const unicodeSkillSlug = customSkillFiles.find((name) => /^skill-proposal-[a-f0-9]{8}$/.test(name));
    expect(unicodeSkillSlug).toBeTruthy();
    const unicodeProjected = readFileSync(join(env.OPENCODE_CONFIG_DIR, "skills/vela-custom", unicodeSkillSlug, "SKILL.md"), "utf8");
    expect(unicodeProjected).toContain("中文命名沉淀资产");
    expect(existsSync(join(env.OPENCODE_CONFIG_DIR, "skills/vela-custom/old-skill/SKILL.md"))).toBe(false);
  });

  it("preserves the OpenCode profile model when an explicit runtime model override is configured", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-profile-default-model-"));
    const profileRoot = join(root, ".opencode/vela");
    const configDir = join(profileRoot, "xdg/config/opencode");
    mkdirSync(configDir, { recursive: true });
    writeFileSync(
      join(configDir, "opencode.json"),
      JSON.stringify({
        model: "metered/profile-default",
        provider: {
          "metered": {
            name: "Metered",
            models: {
              "profile-default": { name: "profile-default" },
              "fast-model": { name: "fast-model" }
            }
          }
        }
      })
    );

    const env = await ensureVelaOpenCodeWorkflowProfile(
      {
        VELA_OPENCODE_PROFILE_ROOT: profileRoot,
        VELA_OPENCODE_MODEL: "metered/fast-model"
      },
      root
    );
    const config = JSON.parse(readFileSync(join(env.OPENCODE_CONFIG_DIR, "opencode.json"), "utf8"));

    expect(config.model).toBe("metered/profile-default");
    expect(config.provider["metered"].models["fast-model"].name).toBe("fast-model");
    expect(config.agent["vela-pilot"].mode).toBe("primary");
  });

  it("parses OpenCode refresh arguments", () => {
    expect(
      parseOpenCodeRefreshArgs([
        "--profile-root",
        ".vela/custom-opencode",
        "--server-url",
        "http://127.0.0.1:4097",
        "--directory",
        ".custom-worktrees/a",
        "--worktree",
        "/tmp/vela-b",
        "--skip-dispose",
        "--json"
      ])
    ).toEqual({
      help: false,
      json: true,
      repairSchema: false,
      skipDispose: true,
      profileRoot: ".vela/custom-opencode",
      serverUrl: "http://127.0.0.1:4097",
      directories: [".custom-worktrees/a", "/tmp/vela-b"]
    });
  });

  it("parses OpenCode schema repair as an explicit refresh action", () => {
    expect(parseOpenCodeRefreshArgs(["--repair-schema"])).toMatchObject({
      repairSchema: true
    });
  });

  it("resolves OpenCode refresh targets from recorded dev runtime state and flat worktrees", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-opencode-refresh-plan-"));
    mkdirSync(join(root, ".vela-worktrees/task-a"), { recursive: true });
    mkdirSync(join(root, ".vela-worktrees/task-b"), { recursive: true });
    mkdirSync(join(root, ".vela/runtime"), { recursive: true });
    writeFileSync(
      devRuntimeStatePath(root),
      JSON.stringify({
        opencodeServerUrl: "http://127.0.0.1:4098"
      })
    );

    expect(resolveOpenCodeRefreshPlan({ root, env: {}, args: { directories: [] } })).toEqual({
      serverUrl: "http://127.0.0.1:4098",
      worktreeRoot: join(root, ".vela-worktrees"),
      directories: [join(root, ".vela-worktrees/task-a"), join(root, ".vela-worktrees/task-b")]
    });
  });

  it("refreshes the OpenCode profile and disposes discovered worktree instances", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-opencode-refresh-"));
    mkdirSync(join(root, ".vela-worktrees/task-a"), { recursive: true });
    mkdirSync(join(root, ".vela/runtime"), { recursive: true });
    writeFileSync(
      devRuntimeStatePath(root),
      JSON.stringify({
        opencodeServerUrl: "http://127.0.0.1:4099/"
      })
    );
    const calls = [];

    const result = await refreshOpenCodeDev({
      root,
      env: {},
      deps: {
        async ensureProfile(env, profileRoot) {
          calls.push(["ensure", env.VELA_OPENCODE_PROFILE_ROOT, profileRoot]);
        },
        inspectProfile(input) {
          calls.push(["inspect", input.root]);
          return {
            rootConfigPath: join(root, "opencode.json"),
            rootConfigExists: false,
            profileRoot: join(root, ".opencode/vela"),
            configDir: join(root, ".opencode/vela/xdg/config/opencode"),
            configPath: join(root, ".opencode/vela/xdg/config/opencode/opencode.json"),
            exists: false,
            providers: []
          };
        },
        async fetch(url, init) {
          calls.push(["fetch", url, init?.method]);
          return new Response("true", { status: 200 });
        }
      }
    });

    expect(calls).toEqual([
      ["ensure", undefined, root],
      ["inspect", root],
      ["fetch", buildOpenCodeDisposeUrl("http://127.0.0.1:4099", join(root, ".vela-worktrees/task-a")), "POST"]
    ]);
    expect(result.dispose.results).toEqual([{ directory: join(root, ".vela-worktrees/task-a"), ok: true, status: 200 }]);
  });

  it("flags Vela-managed OpenCode data created by an incompatible session_message schema", () => {
    const report = diagnoseOpenCodeSessionMessageColumns({
      dbPath: "/tmp/opencode.db",
      exists: true,
      columns: [
        { name: "id", type: "TEXT", notnull: 0, dflt_value: null },
        { name: "session_id", type: "TEXT", notnull: 1, dflt_value: null },
        { name: "type", type: "TEXT", notnull: 1, dflt_value: null },
        { name: "time_created", type: "INTEGER", notnull: 1, dflt_value: null },
        { name: "time_updated", type: "INTEGER", notnull: 1, dflt_value: null },
        { name: "data", type: "TEXT", notnull: 1, dflt_value: null },
        { name: "seq", type: "INTEGER", notnull: 1, dflt_value: null }
      ]
    });

    expect(report.compatible).toBe(false);
    expect(report.issues).toEqual([
      "session_message.seq is NOT NULL without a default; opencode-ai 1.15.11 does not write this column"
    ]);
    expect(formatOpenCodeDataSchemaInspection(report)).toContain("compatible: no");
  });

  it("fails fast before starting managed OpenCode when its data schema is incompatible", () => {
    expect(() =>
      assertOpenCodeDataSchemaCompatible({
        dbPath: "/tmp/opencode.db",
        exists: true,
        compatible: false,
        issues: ["session_message.seq is NOT NULL without a default; opencode-ai 1.15.11 does not write this column"]
      })
    ).toThrow(/OpenCode data schema is incompatible with pinned opencode-ai 1\.15\.11/);
  });

  it("repairs an incompatible OpenCode data schema by backing up local database files", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-opencode-schema-repair-"));
    const dataDir = join(root, ".opencode/vela/xdg/data/opencode");
    mkdirSync(dataDir, { recursive: true });
    const dbPath = join(dataDir, "opencode.db");
    writeFileSync(dbPath, "db");
    writeFileSync(`${dbPath}-wal`, "wal");
    writeFileSync(`${dbPath}-shm`, "shm");

    const result = repairOpenCodeDataSchema(
      {
        dbPath,
        exists: true,
        compatible: false,
        issues: ["session_message.seq is NOT NULL without a default"]
      },
      { timestamp: "20260605T000000Z" }
    );

    expect(result.repaired).toBe(true);
    expect(existsSync(dbPath)).toBe(false);
    expect(existsSync(`${dbPath}.backup-20260605T000000Z`)).toBe(true);
    expect(existsSync(`${dbPath}-wal.backup-20260605T000000Z`)).toBe(true);
    expect(existsSync(`${dbPath}-shm.backup-20260605T000000Z`)).toBe(true);
  });

  it("exposes the OpenCode app as the task-detail shell when the Vela web entry is requested", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-shell-"));
    const repo = join(root, "conduit");
    mkdirSync(repo);

    const env = buildRuntimeDevEnv(
      {
        repo,
        web: true
      },
      {},
      root
    );

    expect(env).toMatchObject({
      VELA_EXPOSE_OPENCODE_SHELL: "1",
      VELA_OPENCODE_APP_URL: "http://127.0.0.1:5174"
    });
  });

  it("uses the configured OpenCode app port for task-detail shell redirects", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-shell-port-"));
    const repo = join(root, "conduit");
    mkdirSync(repo);

    const env = buildRuntimeDevEnv(
      {
        repo,
        web: true,
        opencodeAppPort: "5188"
      },
      {},
      root
    );

    expect(env).toMatchObject({
      VELA_EXPOSE_OPENCODE_SHELL: "1",
      VELA_OPENCODE_APP_URL: "http://127.0.0.1:5188"
    });
  });

  it("requires an explicit or environment-provided sandbox repo", () => {
    expect(() => buildRuntimeDevEnv({}, {}, tmpdir())).toThrow(/Missing sandbox repo/);
  });

  it("loads local ignored .env values for the low-friction runtime dev entry", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-env-"));
    const repo = join(root, "conduit");
    mkdirSync(repo);
    writeFileSync(
      join(root, ".env"),
      [
        "VELA_SANDBOX_REPO_PATH=./conduit",
        "VELA_OPENCODE_SERVER_URL=http://127.0.0.1:4096",
        "VELA_API_PORT=8799",
        "VELA_SECRET_SHOULD_NOT_PRINT=hidden"
      ].join("\n")
    );

    const env = buildRuntimeDevEnv({}, loadLocalDevEnv(root, {}), root);

    expect(env).toMatchObject({
      VELA_REQUIRE_RUNTIME: "1",
      VELA_SANDBOX_REPO_PATH: repo,
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4096",
      VELA_API_PORT: "8799"
    });
  });

  it("lets the local model setting override stale inherited shell state only for OpenCode model", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-model-env-"));
    writeFileSync(
      join(root, ".env"),
      [
        "VELA_OPENCODE_MODEL=metered/fast-model",
        "VELA_API_PORT=8799"
      ].join("\n")
    );

    const env = loadLocalDevEnv(root, {
      VELA_OPENCODE_MODEL: "metered/stale-model",
      VELA_API_PORT: "8787"
    });

    expect(env).toMatchObject({
      VELA_OPENCODE_MODEL: "metered/fast-model",
      VELA_API_PORT: "8787"
    });
  });

  it("passes the host GitHub CLI config directory to the API when gh PR creation is enabled", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-gh-env-"));
    const repo = join(root, "conduit");
    mkdirSync(repo);

    const env = buildRuntimeDevEnv(
      {},
      {
        HOME: "/home/example",
        VELA_SANDBOX_REPO_PATH: repo,
        VELA_GITHUB_PR_PROVIDER: "gh"
      },
      root
    );

    expect(env.GH_CONFIG_DIR).toBe("/home/example/.config/gh");
  });

  it("builds a web dev env that points the Vite proxy at the runtime API", () => {
    const webEnv = buildWebDevEnv({ port: "8788", webPort: "5174" }, { VELA_API_PROXY_TARGET: "http://127.0.0.1:9999" });

    expect(webEnv).toMatchObject({
      VELA_API_PROXY_TARGET: "http://127.0.0.1:8788",
      VELA_WEB_PORT: "5174"
    });
  });

  it("fails fast instead of silently moving the API to a different port", async () => {
    await expect(
      assertLoopbackPortAvailable("8787", {
        label: "Vela API",
        isPortAvailable: async () => false
      })
    ).rejects.toThrow("Vela API port 8787 is already in use");
  });

  it("keeps the explicit loopback port when it is available", async () => {
    await expect(
      assertLoopbackPortAvailable("8787", {
        label: "Vela API",
        isPortAvailable: async (port) => port === 8787
      })
    ).resolves.toBe("8787");
  });

  it("stops Vela-owned listeners before using a dev port", async () => {
    let available = false;
    const killed = [];
    const result = await ensureLoopbackPortAvailableForDev("8787", {
      label: "Vela API",
      isPortAvailable: async () => available,
      listenerPids: () => [1234, 5678],
      isOwnedProcess: (pid) => pid === 1234,
      kill: (pid, signal) => {
        killed.push({ pid, signal });
        available = true;
      },
      sleep: async () => {}
    });

    const expectedPid = process.platform === "win32" ? 1234 : -1234;
    expect(result).toMatchObject({ port: "8787" });
    expect(killed).toEqual([{ pid: expectedPid, signal: "SIGTERM" }]);
  });

  it("refuses to stop non-Vela-owned listeners on a dev port", async () => {
    await expect(
      ensureLoopbackPortAvailableForDev("8787", {
        label: "Vela API",
        isPortAvailable: async () => false,
        listenerPids: () => [1234],
        isOwnedProcess: () => false
      })
    ).rejects.toThrow("non-Vela-owned process");
  });

  it("can still find an alternate loopback port for callers that explicitly opt into fallback", async () => {
    await expect(
      findAvailableLoopbackPort("8787", {
        attempts: 3,
        isPortAvailable: async (port) => port === 8789
      })
    ).resolves.toBe("8789");
  });

  it("builds an OpenCode app dev env that points the app at the managed OpenCode server", () => {
    const appEnv = buildOpenCodeAppDevEnv(
      { opencode: "http://127.0.0.1:4097", opencodeAppPort: "5175" },
      { PATH: "/usr/bin", VELA_GITHUB_TOKEN: "gh-secret" }
    );

    expect(appEnv).toMatchObject({
      PATH: "/usr/bin",
      OPENCODE_CHANNEL: "prod",
      VITE_OPENCODE_SERVER_HOST: "127.0.0.1",
      VITE_OPENCODE_SERVER_PORT: "4097",
      VELA_OPENCODE_APP_URL: "http://127.0.0.1:5175"
    });
    expect(appEnv).not.toHaveProperty("VELA_GITHUB_TOKEN");
  });

  it("uses the full OpenCode Desktop channel for the development shell unless explicitly overridden", () => {
    expect(buildOpenCodeAppDevEnv({}, {}).OPENCODE_CHANNEL).toBe("prod");
    expect(buildOpenCodeAppDevEnv({}, { OPENCODE_CHANNEL: "dev" }).OPENCODE_CHANNEL).toBe("dev");
  });

  it("can expose native OpenCode chrome in the development shell", () => {
    expect(buildOpenCodeAppDevEnv({ opencodeShellChrome: true }, {}).VITE_VELA_SHOW_OPENCODE_CHROME).toBe("true");
    expect(buildOpenCodeAppDevEnv({}, { VELA_OPENCODE_SHELL_CHROME: "1" }).VITE_VELA_SHOW_OPENCODE_CHROME).toBe("true");
    expect(buildOpenCodeAppDevEnv({}, { VITE_VELA_SHOW_OPENCODE_CHROME: "true" }).VITE_VELA_SHOW_OPENCODE_CHROME).toBe("true");
    expect(buildOpenCodeAppDevEnv({}, {}).VITE_VELA_SHOW_OPENCODE_CHROME).toBeUndefined();
  });

  it("starts the vendored OpenCode shell app unless an external app checkout is requested", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-shell-process-"));

    expect(buildOpenCodeAppDevProcess({ web: true, opencodeAppPort: "5188" }, {}, root)).toMatchObject({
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
        "5188",
        "--strictPort"
      ],
      cwd: root,
      port: "5188"
    });

    expect(buildOpenCodeAppDevProcess({ opencodeApp: "../opencode", opencodeAppPort: "5199" }, {}, root)).toMatchObject({
      kind: "external",
      command: "bun",
      args: [
        "--cwd",
        join(root, "../opencode/packages/app"),
        "dev",
        "--host",
        "127.0.0.1",
        "--port",
        "5199",
        "--strictPort"
      ],
      cwd: join(root, "../opencode"),
      port: "5199"
    });
  });

  it("starts the API through hot-reload by default and built start in fixed mode", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-api-process-"));

    expect(buildApiDevProcess({}, root)).toEqual({
      command: "pnpm",
      args: ["--filter", "@vela/api", "dev"],
      cwd: root
    });
    expect(buildApiDevProcess({ fixed: true }, root)).toEqual({
      command: "pnpm",
      args: ["--filter", "@vela/api", "start"],
      cwd: root
    });

    const apiPackage = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    expect(apiPackage.scripts.dev).toBe("node ../../scripts/api-dev-watch.mjs");
    expect(apiPackage.scripts.start).toBe("node dist/server.js");
  });

  it("starts Vela home through Vite preview in fixed mode", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-web-process-"));

    expect(buildWebDevProcess({ webPort: "5199" }, root)).toMatchObject({
      command: "pnpm",
      args: ["--filter", "@vela/web", "exec", "vite", "--host", "127.0.0.1", "--port", "5199", "--strictPort"],
      cwd: root,
      port: "5199"
    });
    expect(buildWebDevProcess({ fixed: true, webPort: "5199" }, root)).toMatchObject({
      command: "pnpm",
      args: ["--filter", "@vela/web", "exec", "vite", "preview", "--host", "127.0.0.1", "--port", "5199", "--strictPort"],
      cwd: root,
      port: "5199"
    });
  });

  it("starts the vendored OpenCode shell through Vite preview in fixed mode", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-shell-fixed-process-"));

    expect(buildOpenCodeAppDevProcess({ fixed: true, web: true, opencodeAppPort: "5188" }, {}, root)).toMatchObject({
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
        "5188",
        "--strictPort"
      ],
      cwd: root,
      port: "5188"
    });
  });

  it("does not start a vendored shell when an external OpenCode app URL is already managed", () => {
    expect(shouldExposeOpenCodeApp({}, { VELA_OPENCODE_APP_URL: "http://127.0.0.1:5174" })).toBe(true);
    expect(shouldStartOpenCodeApp({}, { VELA_OPENCODE_APP_URL: "http://127.0.0.1:5174" })).toBe(false);
  });

  it("does not pass local secrets into the Vite dev process env", () => {
    const webEnv = buildWebDevEnv(
      { port: "8788" },
      {
        PATH: "/usr/bin",
        UPSTREAM_API_KEY: "upstream-secret",
        VELA_GITHUB_TOKEN: "gh-secret",
        VELA_PRIVATE_SECRET: "private-secret",
        VELA_WEB_PORT: "5173"
      }
    );

    expect(webEnv).toMatchObject({
      PATH: "/usr/bin",
      VELA_API_PROXY_TARGET: "http://127.0.0.1:8788",
      VELA_WEB_PORT: "5173"
    });
    expect(webEnv).not.toHaveProperty("UPSTREAM_API_KEY");
    expect(webEnv).not.toHaveProperty("VELA_GITHUB_TOKEN");
    expect(webEnv).not.toHaveProperty("VELA_PRIVATE_SECRET");
  });

  it("starts a local OpenCode server when the configured loopback endpoint is down", async () => {
    const calls = [];
    const spawned = [];
    const result = await ensureOpenCodeServer(
      {
        VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4096",
        VELA_OPENCODE_BIN: "opencode",
        VELA_SANDBOX_REPO_PATH: "/repo"
      },
      {
        inspectOpenCodeDataSchema: compatibleOpenCodeDataSchema,
        fetch: async (url) => {
          calls.push(String(url));
          if (calls.length === 1) {
            throw new TypeError("fetch failed");
          }
          return openCodeReadyResponse(url) ?? new Response("{}", { status: 404 });
        },
        spawn: (command, args, options) => {
          spawned.push({ command, args, options });
          const child = new EventEmitter();
          child.kill = () => true;
          return child;
        },
        listenerPids: () => [],
        isPortAvailable: async () => false,
        sleep: async () => {}
      }
    );

    expect(result).toMatchObject({ url: "http://127.0.0.1:4096", managed: true });
    expect(spawned).toEqual([
      expect.objectContaining({
        command: "opencode",
        args: ["serve", "--hostname", "127.0.0.1", "--port", "4096"],
        options: expect.objectContaining({
          cwd: "/repo",
          detached: process.platform !== "win32",
          env: expect.objectContaining({
            OPENCODE_CONFIG_DIR: expect.stringContaining(".opencode/vela/xdg/config/opencode"),
            OPENCODE_DISABLE_PROJECT_CONFIG: "true",
            OPENCODE_DISABLE_CLAUDE_CODE_PROMPT: "true",
            OPENCODE_DISABLE_EXTERNAL_SKILLS: "true",
            OPENCODE_ENABLE_QUESTION_TOOL: "true"
          })
        })
      })
    ]);
  });

  it("uses the next loopback port when an unreachable configured port is already occupied", async () => {
    const spawned = [];
    const result = await ensureOpenCodeServer(
      {
        VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4096",
        VELA_OPENCODE_PORT_ATTEMPTS: "2",
        VELA_OPENCODE_BIN: "opencode",
        VELA_SANDBOX_REPO_PATH: "/repo"
      },
      {
        inspectOpenCodeDataSchema: compatibleOpenCodeDataSchema,
        fetch: async (url) => {
          const readyResponse = openCodeReadyResponse(url);
          if (String(url).includes(":4097/") && spawned.some((entry) => entry.args.includes("4097")) && readyResponse) {
            return readyResponse;
          }
          throw new TypeError("fetch failed");
        },
        spawn: (command, args, options) => {
          spawned.push({ command, args, options });
          const child = new EventEmitter();
          child.kill = () => true;
          if (args.includes("4096")) {
            queueMicrotask(() => child.emit("exit", 1, null));
          }
          return child;
        },
        sleep: async () => {},
        probeTimeoutMs: 1
      }
    );

    expect(result).toMatchObject({ url: "http://127.0.0.1:4097", managed: true });
    expect(spawned.map((entry) => entry.args.at(-1))).toContain("4097");
    expect(spawned.at(-1)?.options.env.VELA_OPENCODE_SERVER_URL).toBe("http://127.0.0.1:4097");
  });

  it("skips a reachable loopback server unless explicit attach is enabled", async () => {
    const spawned = [];
    const result = await ensureOpenCodeServer(
      {
        VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4096",
        VELA_OPENCODE_PORT_ATTEMPTS: "2",
        VELA_OPENCODE_BIN: "opencode",
        VELA_SANDBOX_REPO_PATH: "/repo"
      },
      {
        inspectOpenCodeDataSchema: compatibleOpenCodeDataSchema,
        fetch: async (url) => {
          const readyResponse = openCodeReadyResponse(url);
          if (String(url).includes(":4096/")) {
            return readyResponse ?? new Response("{}", { status: 404 });
          }
          if (String(url).includes(":4097/") && spawned.some((entry) => entry.args.includes("4097")) && readyResponse) {
            return readyResponse;
          }
          throw new TypeError("fetch failed");
        },
        spawn: (command, args, options) => {
          spawned.push({ command, args, options });
          const child = new EventEmitter();
          child.kill = () => true;
          return child;
        },
        listenerPids: () => [],
        isPortAvailable: async () => false,
        sleep: async () => {}
      }
    );

    expect(result).toMatchObject({ url: "http://127.0.0.1:4097", managed: true });
    expect(spawned.map((entry) => entry.args.at(-1))).toEqual(["4097"]);
  });

  it("attaches to an explicit existing OpenCode server without taking ownership", async () => {
    const spawned = [];
    const result = await ensureOpenCodeServer(
      {
        VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4098",
        VELA_OPENCODE_ATTACH_EXISTING: "1",
        VELA_OPENCODE_BIN: "opencode",
        VELA_SANDBOX_REPO_PATH: "/repo"
      },
      {
        inspectOpenCodeDataSchema: compatibleOpenCodeDataSchema,
        fetch: async (url) => openCodeReadyResponse(url) ?? new Response("{}", { status: 404 }),
        spawn: (command, args, options) => {
          spawned.push({ command, args, options });
          throw new Error("spawn must not be called for attached OpenCode");
        }
      }
    );

    expect(result).toMatchObject({ url: "http://127.0.0.1:4098", managed: false, child: undefined });
    expect(spawned).toEqual([]);
  });

  it("rejects an explicit existing OpenCode server when the question tool is unavailable", async () => {
    await expect(
      ensureOpenCodeServer(
        {
          VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4098",
          VELA_OPENCODE_ATTACH_EXISTING: "1",
          VELA_OPENCODE_BIN: "opencode",
          VELA_SANDBOX_REPO_PATH: "/repo"
        },
        {
          inspectOpenCodeDataSchema: compatibleOpenCodeDataSchema,
          fetch: async (url) => {
            if (String(url).endsWith("/session/status")) {
              return new Response("{}", { status: 200 });
            }
            if (String(url).endsWith("/experimental/tool/ids")) {
              return new Response(JSON.stringify(["bash", "read", "write"]), { status: 200 });
            }
            throw new Error(`unexpected fetch ${url}`);
          },
          spawn: () => {
            throw new Error("spawn must not be called for attached OpenCode");
          }
        }
      )
    ).rejects.toThrow(/question tool is unavailable/);
  });

  it("restarts a reachable Vela-owned OpenCode server when the question tool is unavailable", async () => {
    const spawned = [];
    const killed = [];
    let existingStopped = false;
    const result = await ensureOpenCodeServer(
      {
        VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4096",
        VELA_OPENCODE_PORT_ATTEMPTS: "1",
        VELA_OPENCODE_BIN: "opencode",
        VELA_SANDBOX_REPO_PATH: "/repo"
      },
      {
        inspectOpenCodeDataSchema: compatibleOpenCodeDataSchema,
        fetch: async (url) => {
          const path = new URL(String(url)).pathname;
          if (path === "/session/status") {
            if (!existingStopped) {
              return new Response("{}", { status: 200 });
            }
            if (spawned.length > 0) {
              return new Response("{}", { status: 200 });
            }
          }
          if (path === "/experimental/tool/ids") {
            return new Response(JSON.stringify(existingStopped ? ["question", "bash", "read"] : ["bash", "read"]), { status: 200 });
          }
          throw new TypeError("fetch failed");
        },
        spawn: (command, args, options) => {
          spawned.push({ command, args, options });
          const child = new EventEmitter();
          child.kill = () => true;
          return child;
        },
        listenerPids: () => [1234],
        isOwnedProcess: () => true,
        isPortAvailable: async () => existingStopped,
        kill: (pid, signal) => {
          killed.push({ pid, signal });
          existingStopped = true;
        },
        sleep: async () => {}
      }
    );

    const expectedPid = process.platform === "win32" ? 1234 : -1234;
    expect(killed).toEqual([{ pid: expectedPid, signal: "SIGTERM" }]);
    expect(spawned.map((entry) => entry.args.at(-1))).toEqual(["4096"]);
    expect(result).toMatchObject({ url: "http://127.0.0.1:4096", managed: true });
  });

  it("stops a reachable Vela-owned OpenCode server before starting the managed server", async () => {
    const spawned = [];
    const killed = [];
    let existingStopped = false;
    const result = await ensureOpenCodeServer(
      {
        VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4096",
        VELA_OPENCODE_PORT_ATTEMPTS: "1",
        VELA_OPENCODE_BIN: "opencode",
        VELA_SANDBOX_REPO_PATH: "/repo"
      },
      {
        inspectOpenCodeDataSchema: compatibleOpenCodeDataSchema,
        fetch: async (url) => {
          const readyResponse = openCodeReadyResponse(url);
          if (!existingStopped && readyResponse) return readyResponse;
          if (spawned.length > 0 && readyResponse) return readyResponse;
          throw new TypeError("fetch failed");
        },
        spawn: (command, args, options) => {
          spawned.push({ command, args, options });
          const child = new EventEmitter();
          child.kill = () => true;
          return child;
        },
        listenerPids: () => [1234],
        isOwnedProcess: () => true,
        isPortAvailable: async () => existingStopped,
        kill: (pid, signal) => {
          killed.push({ pid, signal });
          existingStopped = true;
        },
        sleep: async () => {}
      }
    );

    const expectedPid = process.platform === "win32" ? 1234 : -1234;
    expect(killed).toEqual([{ pid: expectedPid, signal: "SIGTERM" }]);
    expect(spawned.map((entry) => entry.args.at(-1))).toEqual(["4096"]);
    expect(result).toMatchObject({ url: "http://127.0.0.1:4096", managed: true });
  });

  it("continues probing when an OpenCode readiness request hangs", async () => {
    const calls = [];
    const spawned = [];
    const result = await ensureOpenCodeServer(
      {
        VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4099",
        VELA_OPENCODE_BIN: "opencode",
        VELA_SANDBOX_REPO_PATH: "/repo"
      },
      {
        inspectOpenCodeDataSchema: compatibleOpenCodeDataSchema,
        fetch: async (url, init) => {
          calls.push({ url: String(url), signal: init?.signal });
          if (calls.length === 1) {
            throw new TypeError("fetch failed");
          }
          if (calls.length === 2) {
            return new Promise((_, reject) => {
              init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
            });
          }
          return openCodeReadyResponse(url) ?? new Response("{}", { status: 404 });
        },
        spawn: (command, args, options) => {
          spawned.push({ command, args, options });
          const child = new EventEmitter();
          child.kill = () => true;
          return child;
        },
        sleep: async () => {},
        probeTimeoutMs: 1
      }
    );

    expect(result).toMatchObject({ url: "http://127.0.0.1:4099", managed: true });
    expect(spawned).toHaveLength(1);
    expect(calls).toHaveLength(4);
    expect(calls[1]?.signal).toBeTruthy();
  });

  it("waits for the Vela API health endpoint before continuing", async () => {
    const calls = [];
    const sleeps = [];

    await waitForVelaApiReadiness("http://127.0.0.1:8787", {
      fetch: async (url, init) => {
        calls.push({ url: String(url), signal: init?.signal });
        if (calls.length === 1) throw new TypeError("fetch failed");
        if (calls.length === 2) return new Response("starting", { status: 503 });
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
      },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      probeTimeoutMs: 1
    });

    expect(calls.map((call) => call.url)).toEqual([
      "http://127.0.0.1:8787/api/runtime/status",
      "http://127.0.0.1:8787/api/runtime/status",
      "http://127.0.0.1:8787/api/runtime/status"
    ]);
    expect(calls.every((call) => call.signal)).toBe(true);
    expect(sleeps).toEqual([250, 250]);
  });

  it("falls back to the bundled OpenCode server command when local server commands cannot start", async () => {
    const root = mkdtempSync(join(tmpdir(), "vela-runtime-dev-bundled-opencode-"));
    const bundledBin = join(root, "node_modules/.bin/opencode");
    mkdirSync(join(root, "node_modules/.bin"), { recursive: true });
    writeFileSync(bundledBin, "#!/usr/bin/env sh\n");
    const spawned = [];
    let probeAttempts = 0;

    const result = await ensureOpenCodeServer(
      {
        VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:4096",
        VELA_OPENCODE_BIN: "missing-opencode",
        VELA_SANDBOX_REPO_PATH: "/repo"
      },
      {
        inspectOpenCodeDataSchema: compatibleOpenCodeDataSchema,
        root,
        fetch: async (url) => {
          const readyResponse = openCodeReadyResponse(url);
          probeAttempts += 1;
          if (spawned.at(-1)?.command === bundledBin && probeAttempts > 3 && readyResponse) {
            return readyResponse;
          }
          throw new TypeError("fetch failed");
        },
        spawn: (command, args, options) => {
          spawned.push({ command, args, options });
          const child = new EventEmitter();
          child.kill = () => true;
          if (command !== bundledBin) {
            queueMicrotask(() => child.emit("error", new Error("ENOENT")));
          }
          return child;
        },
        sleep: async () => {}
      }
    );

    expect(openCodeServerCommandCandidates({ VELA_OPENCODE_BIN: "missing-opencode" }, root)).toEqual(["missing-opencode", "opencode", bundledBin]);
    expect(result).toMatchObject({ url: "http://127.0.0.1:4096", managed: true, command: bundledBin });
    expect(spawned.map((entry) => entry.command)).toEqual(["missing-opencode", "opencode", bundledBin]);
    expect(spawned.every((entry) => entry.args[0] === "serve")).toBe(true);
  });

  it("does not try to manage a non-local OpenCode endpoint", async () => {
    await expect(
      ensureOpenCodeServer(
        { VELA_OPENCODE_SERVER_URL: "http://opencode.test" },
      {
        inspectOpenCodeDataSchema: compatibleOpenCodeDataSchema,
        fetch: async () => {
            throw new TypeError("fetch failed");
          },
          spawn: () => {
            throw new Error("spawn must not be called");
          }
        }
      )
    ).rejects.toThrow(/OpenCode server is unreachable/);
  });

  it("builds web dev env with VELA_WEB_PORT matching the health probe target", () => {
    const args = parseDevRuntimeArgs(["--web", "--web-port", "5199"]);
    expect(args.web).toBe(true);
    expect(args.webPort).toBe("5199");

    const webEnv = buildWebDevEnv(args);
    const webPort = webEnv.VELA_WEB_PORT ?? "5173";
    expect(webPort).toBe("5199");
  });

  it("propagates VELA_WEB_PORT from environment when not provided as arg", () => {
    const webEnv = buildWebDevEnv({}, { VELA_WEB_PORT: "6188" });
    expect(webEnv.VELA_WEB_PORT).toBe("6188");
  });

  it("defaults web health probe to port 5173 when VELA_WEB_PORT is unset", () => {
    const webEnv = buildWebDevEnv({ web: true });
    expect(webEnv.VELA_API_PROXY_TARGET).toMatch(/http/);
    expect(webEnv.VELA_WEB_PORT).toBeUndefined();
  });

  it("dev-runtime parseDevRuntimeArgs recognizes --web flag for full dev mode", () => {
    const args = parseDevRuntimeArgs(["--web"]);
    expect(args.web).toBe(true);
  });
});
