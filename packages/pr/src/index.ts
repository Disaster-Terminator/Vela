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
  owner: string;
  repo: string;
  headBranch: string;
  baseBranch: string;
  title: string;
  body?: string;
  commitSha: string;
  run?: GhRunner;
};

export function createPullRequestArtifactWithGh(input: CreatePullRequestArtifactWithGhInput): PrArtifact {
  const run = input.run ?? runGh;
  const url = run(input.cwd, [
    "pr",
    "create",
    "--repo",
    `${input.owner}/${input.repo}`,
    "--head",
    input.headBranch,
    "--base",
    input.baseBranch,
    "--title",
    input.title,
    "--body",
    input.body ?? ""
  ]).stdout.trim();

  return {
    schemaVersion: "vela.pr.v1",
    provider: "github",
    owner: input.owner,
    repo: input.repo,
    branch: input.headBranch,
    commitSha: input.commitSha,
    url,
    status: "created"
  };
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
      stdio: ["ignore", "pipe", "pipe"]
    })
  };
}
