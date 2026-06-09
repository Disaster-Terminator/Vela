# Vela

Vela is an OpenCode-native PM-to-PR workflow layer.

The product boundary is intentionally thin:

```txt
OpenCode owns the agent session, tools, questions, permissions, and shell.
Vela owns task state, runtime binding, profile generation, and product API.
```

Vela does not maintain a separate requirement DSL, static skill matcher, or
custom agent runtime. Planning and execution run in one OpenCode primary
session; Vela observes questions, permissions, artifact files, verification, and
PR handoff state.

## Workflow

```txt
planning
  -> agent researches the repo and asks OpenCode-native questions
  -> agent writes .vela/plan.md
  -> user answers the post-plan question
  -> same OpenCode session executes and verifies
  -> agent writes .vela/pr.md
  -> Vela API creates the PR
```

The single planning artifact is:

```txt
.vela/plan.md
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

Local runtime uses an isolated OpenCode profile under `.opencode/vela`.
`scripts/dev-runtime.mjs` generates Vela's OpenCode agents, command, and plugin
into that profile before starting or reusing the OpenCode server.

Vela keeps runtime paths separate:

```txt
.vela/runtime       Vela API database and control state
.vela-worktrees     task repository worktrees used as OpenCode cwd
.vela/plan.md       agent-authored plan inside each task worktree
.vela/pr.md         agent-authored PR handoff inside each task worktree
.opencode/vela      Vela-managed OpenCode profile
.vela-live-runs     isolated live acceptance runs and evidence
```

Typical `.env`:

```txt
VELA_SANDBOX_REPO_PATH=../conduit-realworld-example-app
VELA_OPENCODE_SERVER_URL=http://127.0.0.1:4096
VELA_OPENCODE_PROFILE_ROOT=.opencode/vela
# Optional explicit override. Leave empty to use .opencode/vela/.../opencode.json model.
VELA_OPENCODE_MODEL=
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
