# PR Spike

## Decision

Use Octokit in the backend for P0 PR creation.

Do not use `gh` CLI as a second implementation path, and do not expose GitHub tokens to the frontend.

## Environment

Required:

```txt
GITHUB_TOKEN
```

Optional:

```txt
GITHUB_REPO=owner/repo
```

If `GITHUB_REPO` is absent, Vela can derive `owner/repo` from the target repo's `origin` remote.

## Backend Contract

Frontend calls Vela API only:

```http
POST /api/tasks/:taskId/pr
```

Request body:

```ts
{
  title: string;
  body?: string;
  headBranch?: string;
  baseBranch?: string;
}
```

The backend resolves `headBranch` from the task worktree when omitted. `baseBranch` defaults to the configured sandbox base branch.

Response:

```ts
{
  prNumber: number;
  prUrl: string;
}
```

## Octokit Shape

```ts
await octokit.request("POST /repos/{owner}/{repo}/pulls", {
  owner,
  repo,
  head,
  base,
  title,
  body,
});
```

## Failure Mapping

Map GitHub failures into Vela domain errors:

```txt
401 -> github_auth_failed
403 -> github_permission_or_rate_limit
404 -> github_repo_not_found
422 -> github_pr_unprocessable
```

The UI should display a short user-facing message and preserve the raw API response in logs/artifacts.

## Security Boundary

GitHub token remains in backend environment only.

Frontend can create a PR request, show progress, and show the returned URL. It must never store or transmit a GitHub token.

## P0 Boundary

P0 includes branch push and PR creation. It excludes OAuth, webhook handling, merge automation, status-check orchestration, and multi-account GitHub identity management.

