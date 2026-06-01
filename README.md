# Vela

Vela is an OpenCode-native PM-to-PR workflow layer.

The product boundary is intentionally thin:

```txt
OpenCode owns the agent session, tools, questions, permissions, and shell.
Vela owns task state, runtime binding, profile generation, and product API.
```

Vela does not maintain a separate requirement DSL, static skill matcher, or
custom orchestration framework. Planning and execution are implemented through
OpenCode custom agents, a slash command, and permission profiles.

## Workflow

```txt
vela-plan agent
  - read/research the repo
  - ask OpenCode-native questions when requirements are unclear
  - write one task-scoped plan file

/build-plan <taskId>

vela-build agent
  - receives write permissions
  - executes the approved plan in the same OpenCode task session
```

The single planning artifact is:

```txt
.vela/tasks/<taskId>/plan.md
```

The ready marker is:

```txt
<!-- vela:plan-ready -->
```

Vela indexes the plan and records execution state as:

```txt
plan -> execution_run -> change_summary -> verify_report -> pr_artifact
```

## Workspace

```txt
apps/api
apps/opencode-shell
packages/core
packages/storage
packages/opencode-runner
packages/repo-runner
packages/verifier
packages/pr
```

## Setup

```bash
pnpm install
pnpm run build
pnpm run test
```

## Runtime

Local runtime uses an isolated OpenCode profile under `.vela/opencode`.
`scripts/dev-runtime.mjs` generates Vela's OpenCode agents, command, and plugin
into that profile before starting or reusing the OpenCode server.

Typical `.env`:

```txt
VELA_SANDBOX_REPO_PATH=../conduit-realworld-example-app
VELA_OPENCODE_SERVER_URL=http://127.0.0.1:4096
VELA_OPENCODE_PROFILE_ROOT=.vela/opencode
VELA_OPENCODE_MODEL=litellm-cloud/doubao-seed-2.0-lite
VELA_OPENCODE_FALLBACK_MODEL=volcano/doubao-seed-2.0-lite
VELA_GITHUB_PR_PROVIDER=gh
```

Start the runtime:

```bash
pnpm dev
```

Inspect generated OpenCode profile wiring:

```bash
pnpm run opencode:doctor
```

Build just the OpenCode shell:

```bash
pnpm run build:opencode-shell
```

## Design Notes

Useful architecture docs:

```txt
docs/architecture/vela-opencode-agent-command-orchestration.md
docs/operations/opencode-omo-evidence.md
docs/operations/opencode-profile-config.md
docs/operations/runtime-event-mapping.md
```

Current execution plan:

```txt
docs/superpowers/plans/2026-06-01-vela-opencode-agent-command-reset.md
```
