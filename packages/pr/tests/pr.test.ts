import { describe, expect, it, vi } from "vitest";
import {
  commitAndPushBranch,
  createPullRequestArtifact,
  createPullRequestArtifactWithGh,
  githubRepoFromGitRemoteUrl,
  githubCliEnvForHostAuth,
  mapGithubError
} from "../src/index.js";

describe("PR handoff", () => {
  it("commits and pushes the task branch with git only inside the worktree", () => {
    const run = vi.fn(() => ({ stdout: "abc123\n" }));

    const result = commitAndPushBranch({
      cwd: "/tmp/worktree",
      branch: "vela/task-1",
      message: "Implement task",
      run
    });

    expect(run.mock.calls.map((call) => call[1])).toEqual([
      ["add", "-A"],
      ["commit", "-m", "Implement task"],
      ["rev-parse", "HEAD"],
      ["push", "origin", "vela/task-1"]
    ]);
    expect(result).toEqual({ branch: "vela/task-1", commitSha: "abc123" });
    expect(run.mock.calls.every((call) => call[0] === "/tmp/worktree")).toBe(true);
  });

  it("creates a PR artifact through an Octokit-compatible request without storing tokens", async () => {
    const request = vi.fn(async () => ({
      data: {
        number: 7,
        html_url: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/7"
      }
    }));

    const artifact = await createPullRequestArtifact({
      octokit: { request },
      owner: "Disaster-Terminator",
      repo: "conduit-realworld-example-app",
      headBranch: "vela/task-1",
      baseBranch: "main",
      title: "Add word count",
      body: "Verified by Vela",
      commitSha: "abc123"
    });

    expect(request).toHaveBeenCalledWith("POST /repos/{owner}/{repo}/pulls", {
      owner: "Disaster-Terminator",
      repo: "conduit-realworld-example-app",
      head: "vela/task-1",
      base: "main",
      title: "Add word count",
      body: "Verified by Vela"
    });
    expect(JSON.stringify(artifact)).not.toContain("token");
    expect(artifact).toEqual({
      schemaVersion: "vela.pr.v1",
      provider: "github",
      owner: "Disaster-Terminator",
      repo: "conduit-realworld-example-app",
      branch: "vela/task-1",
      commitSha: "abc123",
      url: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/7",
      status: "created"
    });
  });

  it("creates a PR artifact through gh CLI for local OAuth based handoff", async () => {
    const run = vi.fn(() => ({
      stdout: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/11\n"
    }));

    const artifact = createPullRequestArtifactWithGh({
      cwd: "/tmp/worktree",
      owner: "Disaster-Terminator",
      repo: "conduit-realworld-example-app",
      headBranch: "vela/task-1",
      baseBranch: "main",
      title: "Add word count",
      body: "Verified by Vela",
      commitSha: "abc123",
      run
    });

    expect(run).toHaveBeenCalledWith("/tmp/worktree", [
      "pr",
      "create",
      "--repo",
      "Disaster-Terminator/conduit-realworld-example-app",
      "--head",
      "vela/task-1",
      "--base",
      "main",
      "--title",
      "Add word count",
      "--body",
      "Verified by Vela"
    ]);
    expect(JSON.stringify(artifact)).not.toContain("token");
    expect(artifact).toEqual({
      schemaVersion: "vela.pr.v1",
      provider: "github",
      owner: "Disaster-Terminator",
      repo: "conduit-realworld-example-app",
      branch: "vela/task-1",
      commitSha: "abc123",
      url: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/11",
      status: "created"
    });
  });

  it("lets gh CLI infer the repository from the worktree remote when owner and repo are omitted", async () => {
    const run = vi.fn(() => ({
      stdout: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/12\n"
    }));

    const artifact = createPullRequestArtifactWithGh({
      cwd: "/tmp/worktree",
      headBranch: "vela/task-1",
      baseBranch: "main",
      title: "Add word count",
      body: "Verified by Vela",
      commitSha: "abc123",
      run
    });

    expect(run).toHaveBeenCalledWith("/tmp/worktree", [
      "pr",
      "create",
      "--head",
      "vela/task-1",
      "--base",
      "main",
      "--title",
      "Add word count",
      "--body",
      "Verified by Vela"
    ]);
    expect(artifact).toMatchObject({
      owner: "Disaster-Terminator",
      repo: "conduit-realworld-example-app",
      branch: "vela/task-1",
      commitSha: "abc123",
      url: "https://github.com/Disaster-Terminator/conduit-realworld-example-app/pull/12"
    });
  });

  it("keeps Vela OpenCode XDG isolation out of gh CLI host authentication", () => {
    const env = githubCliEnvForHostAuth({
      HOME: "/home/raystorm",
      XDG_CONFIG_HOME: "/repo/.opencode/vela/xdg/config",
      OPENCODE_CONFIG_DIR: "/repo/.opencode/vela/xdg/config/opencode",
      GH_TOKEN: undefined
    });

    expect(env.XDG_CONFIG_HOME).toBeUndefined();
    expect(env.GH_CONFIG_DIR).toBe("/home/raystorm/.config/gh");
    expect(env.HOME).toBe("/home/raystorm");
  });

  it("parses GitHub owner and repo from common remote URLs", () => {
    expect(githubRepoFromGitRemoteUrl("https://github.com/Disaster-Terminator/conduit-realworld-example-app.git")).toEqual({
      owner: "Disaster-Terminator",
      repo: "conduit-realworld-example-app"
    });
    expect(githubRepoFromGitRemoteUrl("git@github.com:Disaster-Terminator/conduit-realworld-example-app.git")).toEqual({
      owner: "Disaster-Terminator",
      repo: "conduit-realworld-example-app"
    });
  });

  it("maps GitHub API status codes to Vela domain errors", () => {
    expect(mapGithubError({ status: 401 })).toBe("github_auth_failed");
    expect(mapGithubError({ status: 403 })).toBe("github_permission_or_rate_limit");
    expect(mapGithubError({ status: 404 })).toBe("github_repo_not_found");
    expect(mapGithubError({ status: 422 })).toBe("github_pr_unprocessable");
    expect(mapGithubError({ status: 500 })).toBe("github_unknown_error");
  });
});
