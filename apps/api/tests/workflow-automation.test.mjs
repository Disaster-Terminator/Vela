import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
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
  it("keeps GitHub CI quality gates quiet and allows Bun postinstall", () => {
    const workflow = readFileSync(resolve(repoRoot, ".github/workflows/quality-gates.yml"), "utf8");
    const workspace = readFileSync(resolve(repoRoot, "pnpm-workspace.yaml"), "utf8");

    expect(workflow).toContain("pnpm run gate:ci -- --quiet");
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

  it("prints captured output when a quiet quality gate fails", () => {
    const logs = [];
    const errors = [];
    const { spawnSync } = spawnStub([
      { status: 1, stdout: "failing test output\n", stderr: "stack trace\n" }
    ]);

    const result = runQualityGate("pre-push", {
      quiet: true,
      spawnSync,
      log: (line) => logs.push(line),
      error: (line) => errors.push(line),
      env: {}
    });

    expect(result.status).toBe(1);
    expect(logs).toEqual(["[quality-gate] pre-push: running 2 checks"]);
    expect(errors.join("\n")).toContain("failed pnpm run test");
    expect(errors.join("\n")).toContain("failing test output");
    expect(errors.join("\n")).toContain("stack trace");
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
      "[pusher] ok git pull --rebase",
      "[pusher] ok bd dolt push",
      "[pusher] ok git push",
      "[pusher] clean and up to date"
    ]);
  });

  it("documents pusher ordering and clean-worktree checks in the help output", () => {
    const help = pusherHelpText();

    expect(help).toContain("git pull --rebase");
    expect(help).toContain("bd dolt push");
    expect(help).toContain("git push [git push args]");
    expect(help).toContain("fails if the repository is dirty");
  });
});
