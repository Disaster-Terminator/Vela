import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runQualityGate } from "../../../scripts/quality-gate-lib.mjs";
import { committerHelpText, pusherHelpText, runCommitterWorkflow, runPusherWorkflow } from "../../../scripts/git-workflow.mjs";

const repoRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));

function spawnStub(results = []) {
  const calls = [];
  const spawnSync = (command, args, options) => {
    calls.push({ command, args, options });
    return results.shift() ?? { status: 0, stdout: "", stderr: "" };
  };
  return { calls, spawnSync };
}

describe("workflow automation scripts", () => {
  it("splits GitHub CI quality gates and keeps live acceptance out of cloud CI", () => {
    const workflow = readFileSync(resolve(repoRoot, ".github/workflows/quality-gates.yml"), "utf8");
    const workspace = readFileSync(resolve(repoRoot, "pnpm-workspace.yaml"), "utf8");

    expect(workflow).toContain("pnpm run gate:ci:typecheck -- --quiet");
    expect(workflow).toContain("pnpm run gate:ci:test -- --quiet");
    expect(workflow).toContain("pnpm run gate:ci:build -- --quiet");
    expect(workflow).not.toContain("pnpm run gate:ci -- --quiet");
    expect(workflow).not.toContain("acceptance:live-pr");
    expect(workflow).toContain("VELA_QUALITY_GATE_ARTIFACT_DIR");
    expect(workflow).toContain("actions/upload-artifact");
    expect(workspace).toMatch(/onlyBuiltDependencies:[\s\S]*-\s+"?bun"?/);
  });

  it("summarizes successful quiet quality gates without streaming child output", () => {
    const logs = [];
    const errors = [];
    const { calls, spawnSync } = spawnStub([
      { status: 0, stdout: "very noisy test output\n", stderr: "" },
      { status: 0, stdout: "very noisy build output\n", stderr: "" }
    ]);

    const result = runQualityGate("pre-commit", {
      quiet: true,
      spawnSync,
      log: (line) => logs.push(line),
      error: (line) => errors.push(line),
      env: {}
    });

    expect(result.status).toBe(0);
    expect(logs).toEqual([
      "[quality-gate] pre-commit: running 2 checks",
      "[quality-gate] pre-commit: ok pnpm --filter @vela/opencode-runner test",
      "[quality-gate] pre-commit: ok pnpm --filter @vela/opencode-runner build"
    ]);
    expect(errors).toEqual([]);
    expect(calls.every((call) => call.options.stdio === "pipe")).toBe(true);
  });

  it("tails captured output and stores full logs when a quiet quality gate fails", () => {
    const logs = [];
    const errors = [];
    const artifactDir = mkdtempSync(resolve(tmpdir(), "vela-quality-gate-"));
    const noisyStdout = Array.from({ length: 80 }, (_, index) => `stdout line ${index + 1}`).join("\n");
    const noisyStderr = Array.from({ length: 80 }, (_, index) => `stderr line ${index + 1}`).join("\n");
    const { spawnSync } = spawnStub([
      { status: 1, stdout: `${noisyStdout}\n`, stderr: `${noisyStderr}\n` }
    ]);

    try {
      const result = runQualityGate("pre-push", {
        quiet: true,
        spawnSync,
        log: (line) => logs.push(line),
        error: (line) => errors.push(line),
        env: {},
        artifactDir,
        outputTailLines: 5
      });

      expect(result.status).toBe(1);
      expect(logs).toEqual(["[quality-gate] pre-push: running 2 checks"]);
      const errorText = errors.join("\n");
      expect(errorText).toContain("failed pnpm run test");
      expect(errorText).toContain("full log:");
      expect(errorText).toContain("stdout line 80");
      expect(errorText).toContain("stderr line 80");
      expect(errorText).not.toContain("stdout line 1");
      expect(errorText).not.toContain("stderr line 1");

      const artifactPath = errors.join("\n").match(/full log: (.+\.log)/)?.[1];
      expect(artifactPath).toBeTruthy();
      const artifact = readFileSync(artifactPath, "utf8");
      expect(artifact).toContain("stdout line 1");
      expect(artifact).toContain("stderr line 1");
    } finally {
      rmSync(artifactDir, { recursive: true, force: true });
    }
  });

  it("refreshes the OpenCode profile in post-commit gates without disposing active task instances", () => {
    const logs = [];
    const { calls, spawnSync } = spawnStub([
      { status: 0, stdout: "tests passed\n", stderr: "" },
      { status: 0, stdout: "OpenCode instance dispose: skipped\n", stderr: "" }
    ]);

    const result = runQualityGate("post-commit", {
      quiet: true,
      spawnSync,
      log: (line) => logs.push(line),
      error: () => {},
      env: {}
    });

    expect(result.status).toBe(0);
    expect(calls.map((call) => [call.command, call.args])).toEqual([
      ["pnpm", ["--filter", "@vela/opencode-runner", "test"]],
      ["pnpm", ["run", "opencode:refresh", "--", "--skip-dispose"]]
    ]);
    expect(logs).toContain("[quality-gate] post-commit: ok pnpm run opencode:refresh -- --skip-dispose");
  });

  it("runs commit through git with the provided message and reports the new sha", () => {
    const logs = [];
    const { calls, spawnSync } = spawnStub([
      { status: 0, stdout: "M scripts/quality-gate.mjs\n", stderr: "" },
      { status: 0, stdout: "", stderr: "" },
      { status: 0, stdout: "abc1234\n", stderr: "" }
    ]);

    const result = runCommitterWorkflow(["-m", "fix: quiet workflow"], {
      spawnSync,
      log: (line) => logs.push(line),
      error: () => {}
    });

    expect(result.status).toBe(0);
    expect(calls.map((call) => [call.command, call.args])).toEqual([
      ["git", ["status", "--short"]],
      ["git", ["commit", "-m", "fix: quiet workflow"]],
      ["git", ["rev-parse", "--short", "HEAD"]]
    ]);
    expect(logs.at(-1)).toBe("[committer] committed abc1234");
  });

  it("documents committer staging semantics in the help output", () => {
    const help = committerHelpText();

    expect(help).toContain("scripts/committer --add <file...> --");
    expect(help).toContain("stages only the explicit files");
    expect(help).toContain("never runs git add .");
    expect(help).toContain("does not unless --add is provided");
  });

  it("stages only explicit files when committer receives --add", () => {
    const logs = [];
    const { calls, spawnSync } = spawnStub([
      { status: 0, stdout: "", stderr: "" },
      { status: 0, stdout: "M apps/api/src/server.ts\n", stderr: "" },
      { status: 0, stdout: "", stderr: "" },
      { status: 0, stdout: "def5678\n", stderr: "" }
    ]);

    const result = runCommitterWorkflow(["--add", "apps/api/src/server.ts", "package.json", "--", "-m", "fix: pin live model"], {
      spawnSync,
      log: (line) => logs.push(line),
      error: () => {}
    });

    expect(result.status).toBe(0);
    expect(calls.map((call) => [call.command, call.args])).toEqual([
      ["git", ["add", "--", "apps/api/src/server.ts", "package.json"]],
      ["git", ["status", "--short"]],
      ["git", ["commit", "-m", "fix: pin live model"]],
      ["git", ["rev-parse", "--short", "HEAD"]]
    ]);
    expect(logs.at(-1)).toBe("[committer] committed def5678");
  });

  it("runs the push workflow in the collaboration-safe order", () => {
    const logs = [];
    const { calls, spawnSync } = spawnStub([
      { status: 0, stdout: "Current branch main is up to date.\n", stderr: "" },
      { status: 0, stdout: "Push complete.\n", stderr: "" },
      { status: 0, stdout: "main -> main\n", stderr: "" },
      { status: 0, stdout: "## main...origin/main\n", stderr: "" }
    ]);

    const result = runPusherWorkflow([], {
      spawnSync,
      log: (line) => logs.push(line),
      error: () => {}
    });

    expect(result.status).toBe(0);
    expect(calls.map((call) => [call.command, call.args])).toEqual([
      ["git", ["pull", "--rebase"]],
      ["bd", ["dolt", "push"]],
      ["git", ["push"]],
      ["git", ["status", "--short", "--branch"]]
    ]);
    expect(logs).toEqual([
      "[pusher] running git pull --rebase",
      "[pusher] ok git pull --rebase",
      "[pusher] running bd dolt push",
      "[pusher] ok bd dolt push",
      "[pusher] running git push",
      "[pusher] ok git push",
      "[pusher] clean and up to date"
    ]);
    expect(calls.every((call) => call.options.timeout === 120_000)).toBe(true);
  });

  it("fails the push workflow with a clear timeout error", () => {
    const logs = [];
    const errors = [];
    const { calls, spawnSync } = spawnStub([
      { status: null, stdout: "", stderr: "", error: Object.assign(new Error("spawnSync git ETIMEDOUT"), { code: "ETIMEDOUT" }) }
    ]);

    const result = runPusherWorkflow(["origin", "main"], {
      spawnSync,
      timeoutMs: 50,
      log: (line) => logs.push(line),
      error: (line) => errors.push(line)
    });

    expect(result.status).toBe(1);
    expect(calls.map((call) => [call.command, call.args, call.options.timeout])).toEqual([
      ["git", ["pull", "--rebase"], 50]
    ]);
    expect(logs).toEqual(["[pusher] running git pull --rebase"]);
    expect(errors.join("\n")).toContain("[workflow] timed out after 50ms");
  });

  it("documents pusher ordering and clean-worktree checks in the help output", () => {
    const help = pusherHelpText();

    expect(help).toContain("git pull --rebase");
    expect(help).toContain("bd dolt push");
    expect(help).toContain("git push [git push args]");
    expect(help).toContain("VELA_GIT_WORKFLOW_TIMEOUT_MS");
    expect(help).toContain("repository is dirty");
  });
});
