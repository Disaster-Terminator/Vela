import type { PrArtifact } from "@vela/core";
import { execFileSync } from "node:child_process";

export const prPackageName = "@vela/pr";

export type GitRunResult = {
  stdout: string;
};

export type GitRunner = (cwd: string, args: string[]) => GitRunResult;
export type GhRunner = (cwd: string, args: string[]) => GitRunResult;

export type CommitAndPushInput = {
  cwd: string;
  branch: string;
  message: string;
  remote?: string;
  run?: GitRunner;
};

export type CommitAndPushResult = {
  branch: string;
  commitSha: string;
};

export function commitAndPushBranch(input: CommitAndPushInput): CommitAndPushResult {
  const run = input.run ?? runGit;
  const remote = input.remote ?? "origin";

  run(input.cwd, ["add", "-A"]);
  run(input.cwd, ["commit", "-m", input.message]);
  const commitSha = run(input.cwd, ["rev-parse", "HEAD"]).stdout.trim();
  run(input.cwd, ["push", remote, input.branch]);

  return { branch: input.branch, commitSha };
}

export type OctokitLike = {
  request(route: "POST /repos/{owner}/{repo}/pulls", options: CreatePullRequestRequest): Promise<{
    data: {
      number: number;
      html_url: string;
    };
  }>;
};

export type CreatePullRequestRequest = {
  owner: string;
  repo: string;
  head: string;
  base: string;
  title: string;
  body?: string;
};

export type CreatePullRequestArtifactInput = {
  octokit: OctokitLike;
  owner: string;
  repo: string;
  headBranch: string;
  baseBranch: string;
  title: string;
  body?: string;
  commitSha: string;
};

export async function createPullRequestArtifact(input: CreatePullRequestArtifactInput): Promise<PrArtifact> {
  const response = await input.octokit.request("POST /repos/{owner}/{repo}/pulls", {
    owner: input.owner,
    repo: input.repo,
    head: input.headBranch,
    base: input.baseBranch,
    title: input.title,
    ...(input.body === undefined ? {} : { body: input.body })
  });

  return {
    schemaVersion: "vela.pr.v1",
    provider: "github",
    owner: input.owner,
    repo: input.repo,
    branch: input.headBranch,
    commitSha: input.commitSha,
    url: response.data.html_url,
    status: "created"
  };
}

export type CreatePullRequestArtifactWithGhInput = {
  cwd: string;
  owner?: string;
  repo?: string;
  headBranch: string;
  baseBranch: string;
  title: string;
  body?: string;
  commitSha: string;
  run?: GhRunner;
};

export function createPullRequestArtifactWithGh(input: CreatePullRequestArtifactWithGhInput): PrArtifact {
  const run = input.run ?? runGh;
  const repoArgs = input.owner && input.repo ? ["--repo", `${input.owner}/${input.repo}`] : [];
  const url = run(input.cwd, [
    "pr",
    "create",
    ...repoArgs,
    "--head",
    input.headBranch,
    "--base",
    input.baseBranch,
    "--title",
    input.title,
    "--body",
    input.body ?? ""
  ]).stdout.trim();
  const githubRepo = input.owner && input.repo ? { owner: input.owner, repo: input.repo } : githubRepoFromPullRequestUrl(url);
  if (!githubRepo) {
    throw new Error(`Unable to infer GitHub repository from PR URL: ${url}`);
  }

  return {
    schemaVersion: "vela.pr.v1",
    provider: "github",
    owner: githubRepo.owner,
    repo: githubRepo.repo,
    branch: input.headBranch,
    commitSha: input.commitSha,
    url,
    status: "created"
  };
}

function githubRepoFromPullRequestUrl(url: string): { owner: string; repo: string } | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== "github.com") return undefined;
    const [, owner, repo, resource, number] = parsed.pathname.split("/");
    if (!owner || !repo || resource !== "pull" || !number) return undefined;
    return { owner, repo };
  } catch {
    return undefined;
  }
}

export function githubCliEnvForHostAuth(env: Record<string, string | undefined>): Record<string, string | undefined> {
  const next = { ...env };
  const xdgConfigHome = next.XDG_CONFIG_HOME;
  const opencodeConfigDir = next.OPENCODE_CONFIG_DIR;
  if (!next.GH_CONFIG_DIR && xdgConfigHome && opencodeConfigDir?.startsWith(`${xdgConfigHome}/`)) {
    delete next.XDG_CONFIG_HOME;
    if (next.HOME) next.GH_CONFIG_DIR = `${next.HOME.replace(/\/+$/, "")}/.config/gh`;
  }
  return next;
}

export function githubRepoFromGitRemoteUrl(remoteUrl: string): { owner: string; repo: string } | undefined {
  const trimmed = remoteUrl.trim();
  const ssh = /^git@github\.com:([^/]+)\/(.+?)(?:\.git)?$/.exec(trimmed);
  if (ssh) {
    const [, owner, repo] = ssh;
    if (owner && repo) return { owner, repo };
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname !== "github.com") return undefined;
    const [, owner, rawRepo] = parsed.pathname.split("/");
    const repo = rawRepo?.replace(/\.git$/, "");
    if (!owner || !repo) return undefined;
    return { owner, repo };
  } catch {
    return undefined;
  }
}

export type GithubErrorKind =
  | "github_auth_failed"
  | "github_permission_or_rate_limit"
  | "github_repo_not_found"
  | "github_pr_unprocessable"
  | "github_unknown_error";

export function mapGithubError(error: { status?: number }): GithubErrorKind {
  switch (error.status) {
    case 401:
      return "github_auth_failed";
    case 403:
      return "github_permission_or_rate_limit";
    case 404:
      return "github_repo_not_found";
    case 422:
      return "github_pr_unprocessable";
    default:
      return "github_unknown_error";
  }
}

function runGit(cwd: string, args: string[]): GitRunResult {
  return {
    stdout: execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    })
  };
}

function runGh(cwd: string, args: string[]): GitRunResult {
  return {
    stdout: execFileSync("gh", args, {
      cwd,
      encoding: "utf8",
      env: githubCliEnvForHostAuth(process.env),
      stdio: ["ignore", "pipe", "pipe"]
    })
  };
}
