import { describe, expect, it } from "vitest";
import { buildLivePrRunConfig, parseLivePrArgs } from "../../../scripts/live-pr.mjs";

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
    expect(config.paths.runDir).toBe("/repo/.vela/live-runs/live-test");
    expect(config.paths.repoDir).toBe("/repo/.vela/live-runs/live-test/repo");
    expect(config.paths.evidenceDir).toBe("/repo/.vela/live-runs/live-test/evidence");
    expect(config.env).toMatchObject({
      CI: "1",
      VELA_E2E: "1",
      VELA_API_PORT: "19101",
      VELA_WEB_PORT: "19102",
      VELA_OPENCODE_APP_PORT: "19103",
      VELA_OPENCODE_SERVER_URL: "http://127.0.0.1:19104",
      VELA_WEB_BASE_URL: "http://127.0.0.1:19102",
      VELA_API_BASE_URL: "http://127.0.0.1:19101",
      VELA_OPENCODE_SHELL_URL: "http://127.0.0.1:19103",
      VELA_EVIDENCE_DIR: "/repo/.vela/live-runs/live-test/evidence",
      VELA_SANDBOX_REPO_PATH: "/sandbox",
      VELA_WORKTREE_ROOT: "/repo/.vela/live-runs/live-test/tasks"
    });
    expect(config.playwrightArgs).toEqual(["acceptance:live-pr"]);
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
    expect(config.playwrightArgs).toEqual(["acceptance:live-pr:headless"]);
  });
});
