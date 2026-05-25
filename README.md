# Vela

Vela is a Codex Web-like PM-to-PR delivery system.

The core product boundary is:

```txt
Vela owns the delivery protocol.
OpenCode is an execution backend.
```

P0 is a single execution-agent workflow with multi-stage logical agents:

```txt
Clarifier -> Planner -> Context Locator -> Coder(OpenCode) -> Auditor -> Verifier -> PR
```

## Locked P0 Infrastructure

```txt
API: Fastify
Schema: Zod
Storage: Drizzle + better-sqlite3
Workflow: Vela-owned reducer/orchestrator
Execution: backend-only OpenCode SDK/server adapter
Repo isolation: git worktree per task
PR: backend Octokit
Frontend: Vela-owned Codex Web-like shell with public OSS primitives
```

OpenCode is not exposed to the frontend. Frontend code uses only Vela API types and never imports OpenCode SDK/types or stores GitHub tokens.

## Workspace

Phase 1 uses a pnpm monorepo:

```txt
apps/api
apps/web
packages/core
packages/storage
packages/dsl
packages/skills
packages/orchestrator
packages/model-adapter
packages/opencode-runner
packages/repo-runner
packages/verifier
packages/artifacts
packages/pr
```

Setup and verification:

```bash
pnpm install
pnpm run build
pnpm run typecheck
pnpm run test
```

Local dev stack:

```bash
# one terminal: runtime API + web, with the Vite proxy wired to the API port
pnpm run dev:runtime -- --repo /path/to/conduit-realworld-example-app --opencode http://127.0.0.1:4096 --web
```

Two-terminal mode is still supported:

```bash
# terminal 1: runtime-required API
pnpm run dev:runtime -- --repo /path/to/conduit-realworld-example-app --opencode http://127.0.0.1:4096

# terminal 2
pnpm --filter @vela/web dev
```

The web app listens on `http://127.0.0.1:5173` and proxies `/api/*` to
`http://127.0.0.1:8787` by default. Override the proxy with
`VELA_API_PROXY_TARGET`. When `dev:runtime --web` is used, the script sets the
web proxy to the selected API port automatically. Use `--port` and `--web-port`
when the defaults are occupied.

`dev:runtime` starts the API in runtime-required mode. If the sandbox repo or
OpenCode server is missing, task creation fails before a stuck task can be
created. It sets `VELA_PROJECT_ROOT` so relative `VELA_WORKTREE_ROOT` values stay
under the Vela workspace even though the API package script runs from
`apps/api`.

P0 API acceptance command:

```bash
pnpm run accept:p0
```

Required environment:

```txt
VELA_SANDBOX_REPO_PATH=/path/to/conduit-realworld-example-app
VELA_WORKTREE_ROOT=.vela/worktrees
VELA_ACCEPTANCE_PREPARE_COMMAND="npm install"
```

Relative `VELA_WORKTREE_ROOT` values resolve from `VELA_PROJECT_ROOT` when set,
otherwise from pnpm's invocation directory (`INIT_CWD`). This keeps the managed
worktrees under the Vela workspace even when a filtered package script runs from
`apps/api`.

The command exercises the product API chain and prints task id, artifact chain,
diff files, verifier status, log count, and PR status/URL. Until the real
OpenCode execution adapter is wired into the API process, local dry-run
acceptance can be run with `VELA_ACCEPTANCE_FAKE_EXECUTION=1` and
`VELA_ACCEPTANCE_FAKE_PR=1`; without an execution adapter it fails explicitly
instead of pretending the task completed.

To drive the already-running dev API so the same task remains visible in the
web UI, use the live smoke helper:

```bash
pnpm run smoke:p0-live -- --api http://127.0.0.1:8787 --create-pr
```

This calls the public HTTP API (`create -> clarify -> accept plan -> run -> PR`)
instead of spinning up an in-memory app. If the API was started without a
runtime binding, it fails before answering clarification with the missing
environment variables instead of leaving the task stuck.

By default it creates a fresh smoke task and waits up to 15 minutes. To advance
an existing task, pass `--task <id> --force-existing-task`; without the force
flag it will refuse to mutate an existing task after inspection.

OpenCode shared-server live probe:

```bash
pnpm --filter @vela/opencode-runner build
VELA_OPENCODE_SERVER_URL=http://127.0.0.1:4096 \
pnpm --filter @vela/opencode-runner probe:live
```

The probe creates a throwaway repo with two worktrees, attaches to the configured
OpenCode server, checks `?directory` and `x-opencode-directory` routing, creates
isolated sessions, sends a real `prompt_async`, samples directory-scoped SSE
events, triggers and replies to native OpenCode question and permission
requests, exercises status/diff/abort/dispose, and never stops an attached
server. Strict mode can require both interactive probes to succeed:

```bash
VELA_OPENCODE_SERVER_URL=http://127.0.0.1:4096 \
VELA_OPENCODE_PROBE_REQUIRE_QUESTION=1 \
VELA_OPENCODE_PROBE_REQUIRE_PERMISSION=1 \
pnpm --filter @vela/opencode-runner probe:live
```

If no `VELA_OPENCODE_SERVER_URL` is provided, it starts and owns a managed
fallback server for the probe only.

## Phase 0.5 Spikes

Boundary spike results are documented in:

```txt
docs/spikes/design-freeze.md
docs/spikes/backend-start-gate.md
docs/spikes/runtime-orchestrator-boundary.md
docs/spikes/context-agent-boundary.md
docs/spikes/opencode-control-surface.md
docs/spikes/opencode-runner.md
docs/spikes/conduit-verifier.md
docs/spikes/storage.md
docs/spikes/pr.md
docs/spikes/frontend-task-page.md
docs/spikes/skill-package-boundary.md
```

Key conclusions:

```txt
Design Freeze: P0 architecture is frozen; remaining blocker is implementation evidence, not architecture.
OpenCode Runner: shared attach-first server in P0; per-task opencode serve is fallback/debug only.
Runtime Boundary: OpenCode raw refs and directories are resolved from Vela runtime binding, never from frontend/API input.
Conduit Verifier: npm run test and npm run build -w frontend; no fake lint gate.
Storage: Drizzle + better-sqlite3; sql.js fallback if native install blocks demo.
PR: backend Octokit; token only in backend env.
Skill Package Boundary: a Vela skill is schema-backed, not prompt-only or
schema-only; `contract.json` drives Vela orchestration while `SKILL.md` carries
OpenCode-compatible runtime instructions.
```

## Planning Docs

The canonical plan is `plan.md`.
