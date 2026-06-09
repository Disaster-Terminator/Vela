import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, symlinkSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { DEFAULT_VELA_TASK_WORKTREE_ROOT } from "@vela/core";

export const repoRunnerPackageName = "@vela/repo-runner";

export type RepoRunnerOptions = {
  baseRepoPath: string;
  worktreeRoot: string;
  linkDependencyDirs?: boolean;
  worktreeLayout?: "flat" | "task-root";
  refreshBase?: boolean;
};

export type CreateTaskWorktreeInput = {
  taskId: string;
  baseRef?: string;
};

export type TaskWorktree = {
  taskId: string;
  branch: string;
  path: string;
  baseSha: string;
};

export type WorktreeDiff = {
  stat: string;
  full: string;
};

export type RepoRunner = {
  createTaskWorktree(input: CreateTaskWorktreeInput): TaskWorktree;
  collectDiff(worktreePath: string): WorktreeDiff;
  cleanupWorktree(worktreePath: string): void;
  resolveWorktreePath(taskId: string): string;
};

export function createRepoRunner(options: RepoRunnerOptions): RepoRunner {
  const baseRepoPath = resolve(options.baseRepoPath);
  const worktreeRoot = resolve(options.worktreeRoot);
  const worktreeLayout = options.worktreeLayout ?? "flat";
  const refreshBase = options.refreshBase ?? true;

  if (!existsSync(baseRepoPath)) {
    throw new Error(`Base repo path does not exist: ${baseRepoPath}`);
  }

  assertSeparatedRoots(baseRepoPath, worktreeRoot);
  mkdirSync(worktreeRoot, { recursive: true });
  git(baseRepoPath, "rev-parse", "--git-dir");

  return {
    createTaskWorktree(input: CreateTaskWorktreeInput): TaskWorktree {
      const safeTaskId = sanitizeTaskId(input.taskId);
      const worktreePath = resolveTaskWorktreePath(worktreeRoot, safeTaskId, worktreeLayout);
      refreshRemotesIfAvailable(baseRepoPath, refreshBase);
      const baseRef = resolveBaseRef(baseRepoPath, input.baseRef);
      const baseSha = git(baseRepoPath, "rev-parse", baseRef);
      const branch = `vela/${safeTaskId}`;

      git(baseRepoPath, "worktree", "add", "-b", branch, worktreePath, baseSha);
      excludeVelaRuntimeArtifacts(worktreePath);
      if (options.linkDependencyDirs) {
        linkDependencyDirs(baseRepoPath, worktreePath);
      }

      return {
        taskId: input.taskId,
        branch,
        path: worktreePath,
        baseSha
      };
    },
    collectDiff(worktreePath: string): WorktreeDiff {
      const managedPath = assertInsideRoot(worktreeRoot, worktreePath);
      return {
        stat: git(managedPath, "diff", "--stat"),
        full: git(managedPath, "diff", "--")
      };
    },
    cleanupWorktree(worktreePath: string): void {
      const managedPath = assertInsideRoot(worktreeRoot, worktreePath);
      git(baseRepoPath, "worktree", "remove", "--force", managedPath);
    },
    resolveWorktreePath(taskId: string): string {
      return resolveTaskWorktreePath(worktreeRoot, sanitizeTaskId(taskId), worktreeLayout);
    }
  };
}

export function createRepoRunnerFromEnv(env: NodeJS.ProcessEnv = process.env): RepoRunner {
  const baseRepoPath = env.VELA_SANDBOX_REPO_PATH ?? env.VELA_BASE_REPO_PATH;
  const configuredWorktreeRoot = env.VELA_WORKTREE_ROOT || DEFAULT_VELA_TASK_WORKTREE_ROOT;
  const worktreeLayout = env.VELA_WORKTREE_LAYOUT === "task-root" ? "task-root" : "flat";

  if (!baseRepoPath) {
    throw new Error("VELA_SANDBOX_REPO_PATH is required");
  }

  const worktreeRoot = isAbsolute(configuredWorktreeRoot)
    ? configuredWorktreeRoot
    : resolve(env.VELA_PROJECT_ROOT ?? env.INIT_CWD ?? process.cwd(), configuredWorktreeRoot);

  return createRepoRunner({
    baseRepoPath,
    worktreeRoot,
    worktreeLayout,
    linkDependencyDirs: env.VELA_WORKTREE_LINK_DEPENDENCIES !== "0",
    refreshBase: env.VELA_WORKTREE_REFRESH_BASE !== "0"
  });
}

function resolveTaskWorktreePath(worktreeRoot: string, safeTaskId: string, layout: "flat" | "task-root"): string {
  return layout === "task-root" ? resolveManagedPath(worktreeRoot, safeTaskId, "worktree") : resolveManagedPath(worktreeRoot, safeTaskId);
}

function excludeVelaRuntimeArtifacts(worktreePath: string): void {
  const rawExcludePath = git(worktreePath, "rev-parse", "--git-path", "info/exclude");
  const excludePath = isAbsolute(rawExcludePath) ? rawExcludePath : resolve(worktreePath, rawExcludePath);
  mkdirSync(dirname(excludePath), { recursive: true });
  const current = existsSync(excludePath) ? readFileSync(excludePath, "utf8") : "";
  if (current.split(/\r?\n/).some((line) => line.trim() === "/.vela/")) return;
  const prefix = current.length === 0 || current.endsWith("\n") ? "" : "\n";
  appendFileSync(excludePath, `${prefix}# Vela runtime artifacts\n/.vela/\n`);
}

function linkDependencyDirs(baseRepoPath: string, worktreePath: string): void {
  for (const packageDir of packageDirs(baseRepoPath)) {
    const relativePackageDir = relative(baseRepoPath, packageDir);
    const source = join(packageDir, "node_modules");
    const target = join(worktreePath, relativePackageDir, "node_modules");
    const targetFromWorktree = relative(worktreePath, target);
    if (!existsSync(source) || existsSync(target) || !isGitIgnored(worktreePath, `${targetFromWorktree}/`)) {
      continue;
    }
    symlinkSync(source, target, "dir");
  }
}

function packageDirs(baseRepoPath: string): string[] {
  const dirs = [baseRepoPath];
  for (const entry of readdirSync(baseRepoPath)) {
    const child = join(baseRepoPath, entry);
    try {
      if (lstatSync(child).isDirectory() && existsSync(join(child, "package.json"))) {
        dirs.push(child);
      }
    } catch {
      continue;
    }
  }
  return dirs;
}

function isGitIgnored(cwd: string, path: string): boolean {
  try {
    execFileSync("git", ["check-ignore", path], { cwd, encoding: "utf8" });
    return true;
  } catch {
    return false;
  }
}

function sanitizeTaskId(taskId: string): string {
  const sanitized = taskId
    .split(/[\\/]+/)
    .filter((part) => part !== ".." && part !== ".")
    .join("-")
    .replace(/[^A-Za-z0-9._-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  if (!sanitized) {
    throw new Error(`Invalid task id for worktree path: ${taskId}`);
  }

  return sanitized;
}

function resolveManagedPath(root: string, ...parts: string[]): string {
  return assertInsideRoot(root, resolve(root, ...parts));
}

function assertInsideRoot(root: string, target: string): string {
  const resolvedRoot = resolve(root);
  const resolvedTarget = resolve(target);
  const pathFromRoot = relative(resolvedRoot, resolvedTarget);

  if (pathFromRoot === "" || (!pathFromRoot.startsWith("..") && !isAbsolute(pathFromRoot))) {
    return resolvedTarget;
  }

  throw new Error(`Path is outside worktree root: ${resolvedTarget}`);
}

function assertSeparatedRoots(baseRepoPath: string, worktreeRoot: string): void {
  if (isSameOrInside(baseRepoPath, worktreeRoot) || isSameOrInside(worktreeRoot, baseRepoPath)) {
    throw new Error("VELA_SANDBOX_REPO_PATH and VELA_WORKTREE_ROOT must not overlap");
  }
}

function refreshRemotesIfAvailable(baseRepoPath: string, refreshBase: boolean): void {
  if (!refreshBase) return;
  const remotes = maybeGit(baseRepoPath, "remote")
    .split(/\r?\n/)
    .map((remote) => remote.trim())
    .filter(Boolean);

  for (const remote of remotes) {
    git(baseRepoPath, "fetch", "--prune", remote);
  }
}

function resolveBaseRef(baseRepoPath: string, explicitBaseRef?: string): string {
  if (explicitBaseRef?.trim()) {
    return explicitBaseRef;
  }

  const upstream = maybeGit(baseRepoPath, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}");
  if (upstream) {
    return upstream;
  }

  const branch = maybeGit(baseRepoPath, "rev-parse", "--abbrev-ref", "HEAD");
  if (branch && branch !== "HEAD") {
    const originBranch = `origin/${branch}`;
    if (maybeGit(baseRepoPath, "rev-parse", "--verify", `${originBranch}^{commit}`)) {
      return originBranch;
    }
  }

  return "HEAD";
}

function isSameOrInside(parent: string, target: string): boolean {
  const resolvedParent = resolve(parent);
  const resolvedTarget = resolve(target);
  const pathFromParent = relative(resolvedParent, resolvedTarget);
  return pathFromParent === "" || (!pathFromParent.startsWith("..") && !isAbsolute(pathFromParent));
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  }).trim();
}

function maybeGit(cwd: string, ...args: string[]): string {
  try {
    return git(cwd, ...args);
  } catch {
    return "";
  }
}
