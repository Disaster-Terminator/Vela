# Vela Cloud Runtime Contract

Date: 2026-06-10
Status: product-side handoff
Tracking: `Vela-jpkl.29`

## Purpose

This document defines what Vela must expose before an operations agent can safely host it outside a local workstation.

Vela is not just a web app. It coordinates task state, local repository worktrees, OpenCode sessions, prompts, questions, permissions, artifacts, verification, and PR handoff. Cloud hosting must make those runtime dependencies explicit instead of assuming they all live on `127.0.0.1`.

This is a product/runtime contract only. Do not put personal cloud resource names, domains, tokens, private paths, provider secrets, or deployment logs in this document.

## Recommended First Cloud Shape

Use a single-tenant runtime first:

```text
authenticated owner
  -> Vela web/API public origin
      -> Vela API
      -> OpenCode server/app
      -> persistent volume
          - SQLite runtime DB
          - task artifacts
          - OpenCode profile root
          - task worktrees
```

Do not start with a distributed runner architecture, multi-user auth model, object storage, or cloud SQL migration unless the local PR delivery loop already works and the single-tenant contract is too small.

## Required Product Decisions

### 1. Runtime Mode

Add or document a cloud runtime mode such as:

```text
VELA_RUNTIME_MODE=local | cloud-single-tenant
```

In cloud mode, Vela must fail closed when required public URL, origin, storage, repository, or OpenCode settings are missing. It must not silently fall back to local-only defaults that expose partial behavior.

### 2. Public URL and CORS Contract

Cloud mode needs explicit public URL and origin configuration:

```text
VELA_API_PUBLIC_URL
VELA_WEB_PUBLIC_URL
VELA_OPENCODE_PUBLIC_URL
VELA_ALLOWED_ORIGINS
```

Requirements:

- API links and shell links use configured public URLs, not hard-coded loopback URLs.
- CORS allows only configured origins.
- Local mode can keep localhost-only CORS.
- Cloud mode must not use wildcard CORS.
- Missing or invalid cloud origins should be visible in readiness.

### 3. Storage Roots

Vela must document and validate every durable root:

```text
VELA_DATABASE_PATH
VELA_SANDBOX_REPO_PATH
VELA_WORKTREE_ROOT
VELA_TASK_ARTIFACT_ROOT
VELA_OPENCODE_PROFILE_ROOT
VELA_LIVE_RUN_ROOT
```

Requirements:

- DB path is writable.
- sandbox repo exists.
- worktree root exists, is writable, and does not overlap the sandbox repo.
- artifact root exists and is writable.
- profile root exists and is writable.
- live run root, if enabled, is writable.
- readiness reports each root without leaking secrets or private credential material.

SQLite is acceptable for the first single-tenant cloud runtime if it is on a persistent volume and the backup story is explicit.

## Readiness / Preflight Endpoint

Vela needs a machine-readable preflight endpoint for rollout and monitoring. It may extend `/api/runtime/status` or add a dedicated cloud readiness endpoint.

Implemented product hook:

- `GET /api/runtime/status` is the cloud preflight endpoint.
- In `VELA_RUNTIME_MODE=cloud-single-tenant`, the API reports `deploymentMode`, `ready`, `checks`, `missing`, public URLs, allowed origins, runtime roots, OpenCode server configuration, and PR provider mode.
- Cloud mode implies runtime-required behavior. If preflight is not ready, `POST /api/tasks` fails closed with `RUNTIME_NOT_CONFIGURED`.
- CORS in cloud mode allows only `VELA_ALLOWED_ORIGINS`; local mode keeps localhost-only CORS.
- The API process defaults to `0.0.0.0` in cloud mode unless `VELA_API_HOST` is set explicitly.
- `scripts/dev-runtime.mjs` remains a local development launcher. When reused with `VELA_RUNTIME_MODE=cloud-single-tenant`, it no longer invents loopback public URLs.

Minimum response fields:

```json
{
  "mode": "cloud-single-tenant",
  "ready": false,
  "checks": {
    "database": { "ok": true },
    "sandboxRepo": { "ok": true },
    "worktreeRoot": { "ok": true },
    "artifactRoot": { "ok": true },
    "opencodeProfileRoot": { "ok": true },
    "opencodeServer": { "ok": false, "reason": "unreachable" },
    "prProvider": { "ok": true, "mode": "token" },
    "publicUrls": { "ok": true },
    "allowedOrigins": { "ok": true }
  },
  "missing": ["VELA_OPENCODE_SERVER_URL"]
}
```

Rules:

- Do not output tokens, full environment dumps, cookies, auth headers, or secret-bearing remote URLs.
- Output low-cardinality reasons suitable for monitors.
- Distinguish `chat_only`, `local`, `misconfigured`, `unreachable`, and `full_runtime` or equivalent states.
- Runtime-required failures should block creating new tasks that need runtime binding.

## OpenCode Process Contract

Vela must define how cloud runtime starts and observes OpenCode:

- Does Vela spawn OpenCode server/app, or does an external process manager do it?
- Which URL does Vela use to call OpenCode?
- Which public URL does the browser use for the shell/app?
- Are WebSocket or terminal paths required?
- What happens when OpenCode exits?
- What is the health signal for OpenCode?

The contract should preserve the current boundary:

- OpenCode owns sessions, tools, questions, permissions, shell, and terminal behavior.
- Vela owns task state, runtime binding, profile generation, artifact sync, readiness, and product API.
- Cloud support must not introduce a second Vela-owned agent control plane for the same session semantics.

## GitHub / PR Provider Contract

Cloud runtime must not depend on host `~/.config/gh`.

Supported cloud modes should be explicit:

```text
VELA_GITHUB_PR_PROVIDER=token | disabled
VELA_GITHUB_TOKEN
VELA_GITHUB_OWNER
VELA_GITHUB_REPO
VELA_GITHUB_BASE_BRANCH
```

Requirements:

- If PR creation is enabled, readiness verifies the provider is configured without printing the token.
- If PR creation is disabled, the UI/API should show handoff-only behavior clearly.
- Failures should happen at preflight or PR readiness time, not after a long execution path.

Implemented product hook:

- `VELA_GITHUB_PR_PROVIDER=token` uses `VELA_GITHUB_TOKEN` for the GitHub Pulls API and does not depend on host `~/.config/gh`.
- `VELA_GITHUB_PR_PROVIDER=disabled` is treated as an explicit handoff-only mode by preflight.
- The local/default `gh` path remains available for workstation development and compatibility.

## Startup Contract

Provide one documented cloud startup path. It can be a script, container entrypoint, or process-manager contract, but it must state:

- API host and port.
- web host and port or static serving method.
- OpenCode server/app startup responsibility.
- required persistent volume mounts.
- required environment variables.
- health command or endpoint.
- graceful shutdown expectations.

If `scripts/dev-runtime.mjs` is reused, it needs a cloud mode. Cloud mode cannot hard-code every service to `127.0.0.1` or generate public links from loopback ports.

## Operations Handoff Criteria

The operations side can start deployment preflight only after Vela provides:

- a public URL and CORS contract,
- a readiness/preflight endpoint with the checks above,
- documented persistent roots and backup expectations,
- documented OpenCode process ownership,
- documented PR provider mode,
- a startup path suitable for a single-tenant cloud runtime,
- evidence that the local Pilot/OpenCode PR loop still works or a clear statement that cloud work is only a rehearsal.

Until then, cloud deployment should remain blocked at the operations layer.

## Explicit Non-Goals

- Multi-user workspace authorization.
- Distributed runner scheduling.
- Cloud SQL migration.
- Object storage artifacts.
- Replacing OpenCode session/tool/question/permission semantics.
- Adding personal deployment resource names or secrets to the Vela repository.
