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
Frontend: async-code-web shell reshaped to Vela protocol
```

OpenCode is not exposed to the frontend. Frontend code uses only Vela API types and never imports OpenCode SDK/types or stores GitHub tokens.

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
```

Key conclusions:

```txt
Design Freeze: P0 architecture is frozen; remaining blocker is implementation evidence, not architecture.
OpenCode Runner: per-task opencode serve in P0; shared server deferred.
Conduit Verifier: npm run test and npm run build -w frontend; no fake lint gate.
Storage: Drizzle + better-sqlite3; sql.js fallback if native install blocks demo.
PR: backend Octokit; token only in backend env.
```

## Planning Docs

The canonical plan is `plan.md`.
