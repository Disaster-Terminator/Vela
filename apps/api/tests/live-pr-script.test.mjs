import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildLivePrRunConfig,
  buildLivePrStepEnv,
  copyOpenCodeProfileConfig,
  isLiveNoInstallReady,
  loadLivePrStartEnv,
  parseLivePrArgs,
  pruneLiveRuns,
  refreshLiveRunStatus,
  summarizeStatus,
  validateLiveOpenCodeProfileModel
} from "../../../scripts/live-pr.mjs";

const repoRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));

describe("live PR async runner script", () => {
  it("defaults to a headed asynchronous live run pinned to a git sha", () => {
    const parsed = parseLivePrArgs(["start", "--sha", "abc1234", "--run-id", "live-test", "--repo", "/sandbox"]);
    const config = buildLivePrRunConfig({
      projectRoot: "/repo",
      args: parsed,
      ports: { api: "19101", web: "19102", shell: "19103", opencode: "19104" },
      now: "2026-06-08T12:00:00.000Z"
    });

    expect(config.runId).toBe("live-test");
    expect(config.sha).toBe("abc1234");
    expect(config.mode).toBe("headed");
    expect(config.executionMode).toBe("detached");
    expect(config.paths.runDir).toBe("/repo/.vela-live-runs/live-test");
    expect(config.paths.repoDir).toBe("/repo/.vela-live-runs/live-test/repo");
    expect(config.paths.evidenceDir).toBe("/repo/.vela-live-runs/live-test/evidence");
    expect(config.paths.reportDir).toBe("/repo/.vela-live-runs/live-test/playwright-report");
    expect(config.paths.runtimeDir).toBe("/repo/.vela-live-runs/live-test/runtime");
    expect(config.paths.profileRoot).toBe("/repo/.vela-live-runs/live-test/opencode-profile");
    expect(config.env).toMatchObject({
      CI: "1",
      VELA_E2E: "1",
      VELA_FIXED_RUNTIME: "1",
      VELA_API_PORT: "19101",
      VELA_WEB_PORT: "19102",
      VELA_OPENCODE_APP_PORT: "19103",
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:19104",
      VELA_WEB_BASE_URL: "http://127.0.0.1:19102",
      VELA_API_URL: "http://127.0.0.1:19101",
      VELA_API_PUBLIC_URL: "http://127.0.0.1:19101",
      VELA_API_BASE_URL: "http://127.0.0.1:19101",
      VELA_OPENCODE_SHELL_URL: "http://127.0.0.1:19103",
      VELA_DATABASE_PATH: "/repo/.vela-live-runs/live-test/runtime/vela-api.db",
      VELA_ACTIVE_DATABASE_PATH: "/repo/.vela-live-runs/live-test/runtime/vela-api.db",
      VELA_RUNTIME_ROOT: "/repo/.vela-live-runs/live-test/runtime",
      VELA_EVIDENCE_DIR: "/repo/.vela-live-runs/live-test/evidence",
      VELA_LIVE_RUN_ROOT: "/repo/.vela-live-runs/live-test",
      VELA_OPENCODE_PROFILE_ROOT: "/repo/.vela-live-runs/live-test/opencode-profile",
      VELA_WORKTREE_REFRESH_BASE: "0",
      VELA_E2E_TASK_TIMEOUT_MS: "2700000",
      VELA_SANDBOX_REPO_PATH: "/sandbox",
      VELA_WORKTREE_ROOT: "/repo/.vela-live-runs/live-test/worktrees",
      VELA_TASK_ARTIFACT_ROOT: ".vela"
    });
    expect(config.preflightArgs).toEqual([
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
    ]);
    expect(config.steps).toEqual([
      ["pnpm", ["install", "--frozen-lockfile", "--prefer-offline"]],
      ["pnpm", config.preflightArgs],
      ["pnpm", ["run", "acceptance:live-pr:fixed"]]
    ]);
    expect(config.playwrightArgs).toEqual(["acceptance:live-pr:fixed"]);
  });

  it("supports headless mode for unattended runs", () => {
    const parsed = parseLivePrArgs(["start", "--headless", "--sha", "abc1234", "--run-id", "live-test"]);
    const config = buildLivePrRunConfig({
      projectRoot: "/repo",
      args: parsed,
      ports: { api: "19101", web: "19102", shell: "19103", opencode: "19104" },
      now: "2026-06-08T12:00:00.000Z"
    });

    expect(config.mode).toBe("headless");
    expect(config.playwrightArgs).toEqual(["acceptance:live-pr:fixed:headless"]);
    expect(config.steps.at(-1)).toEqual(["pnpm", ["run", "acceptance:live-pr:fixed:headless"]]);
  });

  it("marks foreground live runs distinctly from detached pinned runs", () => {
    const parsed = parseLivePrArgs(["start", "--foreground", "--sha", "abc1234", "--run-id", "live-test"]);
    const config = buildLivePrRunConfig({
      projectRoot: "/repo",
      args: parsed,
      ports: { api: "19101", web: "19102", shell: "19103", opencode: "19104" },
      now: "2026-06-08T12:00:00.000Z"
    });

    expect(parsed.foreground).toBe(true);
    expect(config.mode).toBe("headed");
    expect(config.executionMode).toBe("foreground");
  });

  it("prints help instead of starting a live run when --help is passed after start", () => {
    expect(parseLivePrArgs(["start", "--foreground", "--help"])).toMatchObject({
      command: "start",
      foreground: true,
      help: true
    });
  });

  it("passes only the explicit OpenCode model override into the async live run status env", () => {
    const parsed = parseLivePrArgs(["start", "--sha", "abc1234", "--run-id", "live-test"]);
    const config = buildLivePrRunConfig({
      projectRoot: "/repo",
      args: parsed,
      ports: { api: "19101", web: "19102", shell: "19103", opencode: "19104" },
      now: "2026-06-08T12:00:00.000Z",
      env: {
        VELA_OPENCODE_MODEL: "litellm-cloud/gpt-5.5",
        VELA_OPENCODE_FALLBACK_MODEL: "volcano/legacy-fallback-model",
        VELA_OPENCODE_AGENT: "pilot"
      }
    });

    expect(config.env).toMatchObject({
      VELA_OPENCODE_MODEL: "litellm-cloud/gpt-5.5",
      VELA_OPENCODE_AGENT: "pilot"
    });
    expect(config.env).not.toHaveProperty("VELA_OPENCODE_FALLBACK_MODEL");
  });

  it("keeps the live task timeout explicit and overridable in the run manifest", () => {
    const parsed = parseLivePrArgs(["start", "--sha", "abc1234", "--run-id", "live-test"]);
    const config = buildLivePrRunConfig({
      projectRoot: "/repo",
      args: parsed,
      ports: { api: "19101", web: "19102", shell: "19103", opencode: "19104" },
      now: "2026-06-08T12:00:00.000Z",
      env: { VELA_E2E_TASK_TIMEOUT_MS: "3600000" }
    });

    expect(config.env.VELA_E2E_TASK_TIMEOUT_MS).toBe("3600000");
  });

  it("loads ignored local .env model override before creating the async live run status env", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-live-env-"));
    writeFileSync(
      join(root, ".env"),
      [
        "VELA_OPENCODE_MODEL=litellm-cloud/gpt-5.5",
        "VELA_OPENCODE_FALLBACK_MODEL=volcano/legacy-fallback-model",
        "VELA_OPENCODE_AGENT=vela-pilot"
      ].join("\n")
    );
    const parsed = parseLivePrArgs(["start", "--sha", "abc1234", "--run-id", "live-test"]);

    const config = buildLivePrRunConfig({
      projectRoot: root,
      args: parsed,
      ports: { api: "19101", web: "19102", shell: "19103", opencode: "19104" },
      now: "2026-06-08T12:00:00.000Z",
      env: loadLivePrStartEnv(root, {})
    });

    expect(config.env).toMatchObject({
      VELA_OPENCODE_MODEL: "litellm-cloud/gpt-5.5",
      VELA_OPENCODE_AGENT: "vela-pilot"
    });
    expect(config.env).not.toHaveProperty("VELA_OPENCODE_FALLBACK_MODEL");
  });

  it("drops inherited color-control variables from live child processes", () => {
    const env = buildLivePrStepEnv({
      NO_COLOR: "1",
      FORCE_COLOR: "1",
      PATH: "/usr/bin",
      VELA_E2E: "1"
    });

    expect(env).toMatchObject({ PATH: "/usr/bin", VELA_E2E: "1" });
    expect(env).not.toHaveProperty("NO_COLOR");
    expect(env).not.toHaveProperty("FORCE_COLOR");
  });

  it("requires installed dependencies before a no-install live run can reuse an isolated repo", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-live-no-install-"));

    expect(isLiveNoInstallReady(root)).toBe(false);

    mkdirSync(join(root, "node_modules"), { recursive: true });
    writeFileSync(join(root, "node_modules/.modules.yaml"), "layoutVersion: 5\n");

    expect(isLiveNoInstallReady(root)).toBe(true);
  });

  it("summarizes runtime and PR acceptance result without requiring raw logs", () => {
    const summary = summarizeStatus({
      runId: "live-test",
      status: "passed",
      sha: "abc1234",
      mode: "headed",
      startedAt: "2026-06-08T12:00:00.000Z",
      completedAt: "2026-06-08T12:10:00.000Z",
      exitCode: 0,
      paths: {
        repoDir: "/repo/.vela-live-runs/live-test/repo",
        evidenceDir: "/repo/.vela-live-runs/live-test/evidence",
        reportDir: "/repo/.vela-live-runs/live-test/playwright-report",
        logPath: "/repo/.vela-live-runs/live-test/live-pr.log"
      },
      env: {
        VELA_WEB_BASE_URL: "http://127.0.0.1:19102",
        VELA_API_BASE_URL: "http://127.0.0.1:19101",
        VELA_OPENCODE_SHELL_URL: "http://127.0.0.1:19103",
        VELA_ACTIVE_DATABASE_PATH: "/repo/.vela-live-runs/live-test/runtime/vela-api.db",
        VELA_OPENCODE_PROFILE_ROOT: "/repo/.vela-live-runs/live-test/opencode-profile",
        VELA_OPENCODE_MODEL: "litellm-cloud/openai/deepseek-v4-flash",
        VELA_OPENCODE_AGENT: "vela-pilot",
        VELA_FIXED_RUNTIME: "1"
      },
      liveResult: {
        taskId: "task-1",
        stage: "pr_created",
        prUrl: "https://github.com/owner/repo/pull/1",
        opencodeSession: {
          sessionId: "ses_live",
          model: "openai/deepseek-v4-flash",
          provider: "litellm-cloud",
          updatedAt: "2026-06-08T12:05:00.000Z",
          tokens: { input: 100, output: 20, reasoning: 5 },
          active: true
        },
        evidenceTimelinePath: "/repo/.vela-live-runs/live-test/evidence/e2e-task-1.json"
      }
    });

    expect(summary.runtime).toMatchObject({
      mode: "fixed",
      database: "/repo/.vela-live-runs/live-test/runtime/vela-api.db",
      opencodeProfile: "/repo/.vela-live-runs/live-test/opencode-profile",
      effectiveModel: "litellm-cloud/openai/deepseek-v4-flash",
      agent: "vela-pilot"
    });
    expect(summary.acceptance).toMatchObject({
      taskId: "task-1",
      stage: "pr_created",
      prUrl: "https://github.com/owner/repo/pull/1",
      opencodeSession: {
        sessionId: "ses_live",
        model: "openai/deepseek-v4-flash",
        provider: "litellm-cloud",
        updatedAt: "2026-06-08T12:05:00.000Z",
        tokens: { input: 100, output: 20, reasoning: 5 },
        active: true
      },
      evidenceTimeline: "/repo/.vela-live-runs/live-test/evidence/e2e-task-1.json"
    });
  });

  it("marks a running live run failed when the runner process disappeared", () => {
    const status = refreshLiveRunStatus(
      {
        runId: "live-test",
        status: "running",
        runnerPid: 999999,
        liveResult: { taskId: "task-1", stage: "executing" }
      },
      {
        now: () => "2026-06-09T10:40:00.000Z",
        kill: () => {
          const error = new Error("not found");
          error.code = "ESRCH";
          throw error;
        }
      }
    );

    expect(status).toMatchObject({
      __refreshed: true,
      status: "failed",
      exitCode: 130,
      completedAt: "2026-06-09T10:40:00.000Z",
      liveResult: {
        taskId: "task-1",
        stage: "executing",
        error: expect.stringContaining("interrupted")
      }
    });
  });

  it("prunes only old terminal live runs and removes their git worktrees", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-live-prune-"));
    const liveRoot = join(root, ".vela-live-runs");
    writeLiveStatus(root, "old-failed", "failed", "2026-06-09T09:00:00.000Z");
    writeLiveStatus(root, "old-stopped", "stopped", "2026-06-09T10:00:00.000Z");
    writeLiveStatus(root, "new-passed", "passed", "2026-06-09T11:00:00.000Z");
    writeLiveStatus(root, "active-running", "running", "2026-06-09T12:00:00.000Z");
    const gitCalls = [];

    const result = pruneLiveRuns({
      projectRoot: root,
      keep: 1,
      runGit(args) {
        gitCalls.push(args);
        return { stdout: "" };
      }
    });

    expect(result.removed.map((run) => run.runId)).toEqual(["old-stopped", "old-failed"]);
    expect(result.kept.map((run) => run.runId)).toEqual(["active-running", "new-passed"]);
    expect(existsSync(join(liveRoot, "old-failed"))).toBe(false);
    expect(existsSync(join(liveRoot, "old-stopped"))).toBe(false);
    expect(existsSync(join(liveRoot, "new-passed"))).toBe(true);
    expect(existsSync(join(liveRoot, "active-running"))).toBe(true);
    expect(gitCalls).toEqual([
      ["worktree", "remove", "--force", join(liveRoot, "old-stopped", "repo")],
      ["worktree", "remove", "--force", join(liveRoot, "old-failed", "repo")],
      ["worktree", "prune"]
    ]);
  });

  it("copies the configured OpenCode provider profile into the isolated live profile", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-live-profile-"));
    const sourceProfileRoot = join(root, ".opencode/vela");
    const targetProfileRoot = join(root, ".vela-live-runs/live-test/opencode-profile");
    const sourceConfigDir = join(sourceProfileRoot, "xdg/config/opencode");
    mkdirSync(sourceConfigDir, { recursive: true });
    writeFileSync(
      join(sourceConfigDir, "opencode.json"),
      JSON.stringify({
        provider: {
          "litellm-cloud": {
            name: "LiteLLM",
            options: { baseURL: "https://llm.example.test/v1", apiKey: "{file:.litellm_api_key}" },
            models: { "gpt-5.5": {} }
          }
        }
      })
    );
    writeFileSync(join(sourceConfigDir, ".litellm_api_key"), "secret-token\n");

    const copied = copyOpenCodeProfileConfig({ projectRoot: root, targetProfileRoot });

    expect(copied).toBe(true);
    expect(readFileSync(join(targetProfileRoot, "xdg/config/opencode/opencode.json"), "utf8")).toContain("litellm-cloud");
    expect(readFileSync(join(targetProfileRoot, "xdg/config/opencode/.litellm_api_key"), "utf8")).toBe("secret-token\n");
  });

  it("validates the pinned OpenCode profile model before starting live acceptance", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-live-model-pin-"));
    const profileRoot = join(root, "opencode-profile");
    const configDir = join(profileRoot, "xdg/config/opencode");
    mkdirSync(configDir, { recursive: true });
    writeFileSync(
      join(configDir, "opencode.json"),
      JSON.stringify({
        model: "litellm-cloud/openai/deepseek-v4-flash",
        provider: {
          "litellm-cloud": {
            models: {
              "openai/deepseek-v4-flash": { name: "openai/deepseek-v4-flash" }
            }
          }
        }
      })
    );

    expect(validateLiveOpenCodeProfileModel({ profileRoot, env: {} })).toEqual({
      model: "litellm-cloud/openai/deepseek-v4-flash",
      source: "profile"
    });
  });

  it("fails fast when the explicit live model override is not in the isolated profile", () => {
    const root = mkdtempSync(join(tmpdir(), "vela-live-model-missing-"));
    const profileRoot = join(root, "opencode-profile");
    const configDir = join(profileRoot, "xdg/config/opencode");
    mkdirSync(configDir, { recursive: true });
    writeFileSync(
      join(configDir, "opencode.json"),
      JSON.stringify({
        provider: {
          "litellm-cloud": {
            models: {
              deep: { name: "deep" }
            }
          }
        }
      })
    );

    expect(() =>
      validateLiveOpenCodeProfileModel({
        profileRoot,
        env: { VELA_OPENCODE_MODEL: "litellm-cloud/openai/deepseek-v4-flash" }
      })
    ).toThrow(/模型未写入 provider model map/);
  });

  it("keeps live as the foreground headed gate and exposes detached live explicitly", () => {
    const pkg = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8"));

    expect(pkg.scripts.live).toBe("node scripts/live-pr.mjs start --foreground");
    expect(pkg.scripts["live:headless"]).toBe("node scripts/live-pr.mjs start --foreground --headless");
    expect(pkg.scripts["live:detached"]).toBe("node scripts/live-pr.mjs start");
    expect(pkg.scripts["live:detached:headless"]).toBe("node scripts/live-pr.mjs start --headless");
    expect(pkg.scripts["live:current"]).toBe("pnpm run acceptance:live-pr:current");
    expect(pkg.scripts["live:current:headless"]).toBe("pnpm run acceptance:live-pr:current:headless");
    expect(pkg.scripts["live:isolated"]).toBeUndefined();
    expect(pkg.scripts["live:isolated:headless"]).toBeUndefined();
    expect(pkg.scripts["live:status"]).toBe("node scripts/live-pr.mjs status");
    expect(pkg.scripts["live:stop"]).toBe("node scripts/live-pr.mjs stop");
    expect(pkg.scripts["live:prune"]).toBe("node scripts/live-pr.mjs prune");
    expect(pkg.scripts.live).not.toContain("--headless");
    expect(pkg.scripts["acceptance:live-pr"]).toBe("node scripts/live-pr.mjs start --foreground");
    expect(pkg.scripts["acceptance:live-pr:headless"]).toBe("node scripts/live-pr.mjs start --foreground --headless");
    expect(pkg.scripts["acceptance:live-pr:detached"]).toBe("node scripts/live-pr.mjs start");
    expect(pkg.scripts["acceptance:live-pr:detached:headless"]).toBe("node scripts/live-pr.mjs start --headless");
    expect(pkg.scripts["acceptance:live-pr:prune"]).toBe("node scripts/live-pr.mjs prune");
    expect(pkg.scripts["acceptance:live-pr:fixed"]).toContain("VELA_FIXED_RUNTIME=1");
    expect(pkg.scripts["acceptance:live-pr:fixed:headless"]).toContain("VELA_FIXED_RUNTIME=1");
    expect(pkg.scripts["acceptance:live-pr:async"]).toBeUndefined();
  });
});

function writeLiveStatus(root, runId, status, startedAt) {
  const runDir = join(root, ".vela-live-runs", runId);
  const repoDir = join(runDir, "repo");
  mkdirSync(repoDir, { recursive: true });
  writeFileSync(
    join(runDir, "status.json"),
    JSON.stringify(
      {
        runId,
        status,
        startedAt,
        paths: {
          runDir,
          repoDir,
          statusPath: join(runDir, "status.json")
        }
      },
      null,
      2
    )
  );
}
