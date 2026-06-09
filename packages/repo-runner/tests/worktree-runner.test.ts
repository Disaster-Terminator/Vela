import { mkdtempSync, existsSync, lstatSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { createRepoRunner, createRepoRunnerFromEnv } from "../src/index.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("repo worktree runner", () => {
  it("creates an isolated task worktree from a base repo and collects diffs", () => {
    const { baseRepoPath, worktreeRoot } = createFixtureRepo();
    const runner = createRepoRunner({ baseRepoPath, worktreeRoot });
    const baseSha = git(baseRepoPath, "rev-parse", "HEAD");

    const worktree = runner.createTaskWorktree({ taskId: "task-1" });
    writeFileSync(join(worktree.path, "README.md"), "hello from task\n");

    const diff = runner.collectDiff(worktree.path);

    expect(worktree.baseSha).toBe(baseSha);
    expect(worktree.branch).toBe("vela/task-1");
    expect(worktree.path).toBe(resolve(worktreeRoot, "task-1"));
    expect(diff.full).toContain("+hello from task");
    expect(diff.stat).toContain("README.md");
  });

  it("excludes Vela runtime artifacts from task worktree git status", () => {
    const { baseRepoPath, worktreeRoot } = createFixtureRepo();
    const runner = createRepoRunner({ baseRepoPath, worktreeRoot });
    const worktree = runner.createTaskWorktree({ taskId: "artifact-task" });

    mkdirSync(join(worktree.path, ".vela"));
    writeFileSync(join(worktree.path, ".vela", "agent-mode.json"), "{}\n");
    writeFileSync(join(worktree.path, ".vela", "plan.md"), "# Plan\n");
    writeFileSync(join(worktree.path, ".vela", "pr.md"), "# PR\n");
    writeFileSync(join(worktree.path, "README.md"), "changed\n");

    const status = git(worktree.path, "status", "--porcelain");
    const excludePath = git(worktree.path, "rev-parse", "--git-path", "info/exclude");

    expect(status).toContain("README.md");
    expect(status).not.toContain(".vela");
    expect(readText(resolveMaybe(worktree.path, excludePath))).toContain("/.vela/");
  });

  it("creates task worktrees from the latest upstream baseline when available", () => {
    const { baseRepoPath, worktreeRoot } = createFixtureRepo();
    const remotePath = createBareRemoteFrom(baseRepoPath);
    const updaterPath = cloneRemote(remotePath, "remote-updater");
    writeFileSync(join(updaterPath, "README.md"), "hello from remote\n");
    git(updaterPath, "commit", "-am", "remote update");
    git(updaterPath, "push", "origin", "main");
    const latestRemoteSha = git(updaterPath, "rev-parse", "HEAD");

    const runner = createRepoRunner({ baseRepoPath, worktreeRoot });
    const worktree = runner.createTaskWorktree({ taskId: "latest-baseline" });

    expect(worktree.baseSha).toBe(latestRemoteSha);
    expect(git(worktree.path, "rev-parse", "HEAD")).toBe(latestRemoteSha);
  });

  it("keeps task ids inside the configured worktree root", () => {
    const { baseRepoPath, worktreeRoot } = createFixtureRepo();
    const runner = createRepoRunner({ baseRepoPath, worktreeRoot });

    const worktree = runner.createTaskWorktree({ taskId: "../escape/task" });

    expect(worktree.path.startsWith(resolve(worktreeRoot))).toBe(true);
    expect(worktree.path).toBe(resolve(worktreeRoot, "escape-task"));
  });

  it("removes only managed worktrees inside the configured root", () => {
    const { baseRepoPath, worktreeRoot } = createFixtureRepo();
    const runner = createRepoRunner({ baseRepoPath, worktreeRoot });
    const worktree = runner.createTaskWorktree({ taskId: "cleanup-task" });

    expect(existsSync(worktree.path)).toBe(true);
    runner.cleanupWorktree(worktree.path);

    expect(existsSync(worktree.path)).toBe(false);
    expect(() => runner.cleanupWorktree(resolve(worktreeRoot, "../outside"))).toThrow(/outside worktree root/);
  });

  it("constructs the runner from explicit Vela environment variables", () => {
    const { baseRepoPath, worktreeRoot } = createFixtureRepo();
    const runner = createRepoRunnerFromEnv({
      VELA_SANDBOX_REPO_PATH: baseRepoPath,
      VELA_WORKTREE_ROOT: worktreeRoot
    });

    expect(runner.resolveWorktreePath("env-task")).toBe(resolve(worktreeRoot, "env-task"));
  });

  it("can link ignored dependency directories into task worktrees", () => {
    const { baseRepoPath, worktreeRoot } = createFixtureRepo();
    mkdirSync(join(baseRepoPath, "node_modules"));
    mkdirSync(join(baseRepoPath, "frontend"));
    writeFileSync(join(baseRepoPath, "frontend", "package.json"), JSON.stringify({ scripts: { build: "vite build" } }));
    mkdirSync(join(baseRepoPath, "frontend", "node_modules"));
    git(baseRepoPath, "add", "frontend/package.json");
    git(baseRepoPath, "commit", "-m", "add frontend package");
    const runner = createRepoRunner({ baseRepoPath, worktreeRoot, linkDependencyDirs: true });

    const worktree = runner.createTaskWorktree({ taskId: "deps-task" });

    expect(lstatSync(join(worktree.path, "node_modules")).isSymbolicLink()).toBe(true);
    expect(lstatSync(join(worktree.path, "frontend", "node_modules")).isSymbolicLink()).toBe(true);
    expect(git(worktree.path, "status", "--porcelain")).toBe("");
  });

  it("defaults env-created worktrees to a dedicated flat Vela worktree root", () => {
    const { baseRepoPath } = createFixtureRepo();
    const runner = createRepoRunnerFromEnv({
      VELA_SANDBOX_REPO_PATH: baseRepoPath,
      INIT_CWD: process.cwd()
    });

    expect(runner.resolveWorktreePath("env-task")).toBe(resolve(".vela-worktrees/env-task"));
  });

  it("keeps explicit VELA_WORKTREE_ROOT on the flat layout by default", () => {
    const { baseRepoPath } = createFixtureRepo();
    const invocationRoot = mkdtempSync(join(tmpdir(), "vela-invocation-root-"));
    tempDirs.push(invocationRoot);

    const runner = createRepoRunnerFromEnv({
      VELA_SANDBOX_REPO_PATH: baseRepoPath,
      VELA_WORKTREE_ROOT: ".custom-worktrees",
      INIT_CWD: invocationRoot
    });

    expect(runner.resolveWorktreePath("env-task")).toBe(resolve(invocationRoot, ".custom-worktrees/env-task"));
  });

  it("can use task-root layout with an explicit VELA_WORKTREE_ROOT", () => {
    const { baseRepoPath } = createFixtureRepo();
    const invocationRoot = mkdtempSync(join(tmpdir(), "vela-invocation-task-root-"));
    tempDirs.push(invocationRoot);

    const runner = createRepoRunnerFromEnv({
      VELA_SANDBOX_REPO_PATH: baseRepoPath,
      VELA_WORKTREE_ROOT: ".vela/runtime/tasks",
      VELA_WORKTREE_LAYOUT: "task-root",
      INIT_CWD: invocationRoot
    });

    expect(runner.resolveWorktreePath("env-task")).toBe(resolve(invocationRoot, ".vela/runtime/tasks/env-task/worktree"));
  });

  it("rejects overlapping base repo and worktree roots", () => {
    const { baseRepoPath } = createFixtureRepo();

    expect(() => createRepoRunner({ baseRepoPath, worktreeRoot: join(baseRepoPath, ".vela", "worktrees") })).toThrow(
      /must not overlap/
    );
    expect(() => createRepoRunner({ baseRepoPath, worktreeRoot: dirname(baseRepoPath) })).toThrow(/must not overlap/);
  });
});

function createFixtureRepo(): { baseRepoPath: string; worktreeRoot: string } {
  const root = mkdtempSync(join(tmpdir(), "vela-repo-runner-"));
  tempDirs.push(root);
  const baseRepoPath = join(root, "repo");
  const worktreeRoot = join(root, "worktrees");
  mkdirSync(baseRepoPath);
  mkdirSync(worktreeRoot);
  git(baseRepoPath, "init", "-b", "main");
  git(baseRepoPath, "config", "user.email", "vela@example.test");
  git(baseRepoPath, "config", "user.name", "Vela Test");
  writeFileSync(join(baseRepoPath, "README.md"), "hello\n");
  writeFileSync(join(baseRepoPath, ".gitignore"), "node_modules\n");
  git(baseRepoPath, "add", "README.md", ".gitignore");
  git(baseRepoPath, "commit", "-m", "initial");
  return { baseRepoPath, worktreeRoot };
}

function createBareRemoteFrom(baseRepoPath: string): string {
  const remotePath = join(dirname(baseRepoPath), "remote.git");
  git(dirname(baseRepoPath), "init", "--bare", remotePath);
  git(remotePath, "symbolic-ref", "HEAD", "refs/heads/main");
  git(baseRepoPath, "remote", "add", "origin", remotePath);
  git(baseRepoPath, "push", "-u", "origin", "main");
  return remotePath;
}

function cloneRemote(remotePath: string, name: string): string {
  const clonePath = join(dirname(remotePath), name);
  git(dirname(remotePath), "clone", remotePath, clonePath);
  git(clonePath, "config", "user.email", "vela@example.test");
  git(clonePath, "config", "user.name", "Vela Test");
  return clonePath;
}

function resolveMaybe(cwd: string, path: string): string {
  return isAbsolute(path) ? path : resolve(cwd, path);
}

function readText(path: string): string {
  return readFileSync(path, "utf8");
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}
