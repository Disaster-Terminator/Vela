# Backend Start Gate

## Decision

The backend architecture is ready to start Phase 1 scaffolding, and the P0 design is frozen.

This gate does not mean every prompt or policy is final. It means the core ownership boundary is settled enough that implementation can begin without likely architectural rewrite.

The final freeze record is `docs/spikes/design-freeze.md`. It incorporates the local `meta.md` / `pro.md` reviews and three completed Retinue cross-checks from 2026-05-21.

Retinue full-plan audits on 2026-05-21 returned advisory support for this gate, but all three jobs were marked `stalled` because read-only child sessions emitted patch/write intent. Those outputs are treated as advisory only, not formal evidence. The formal decision rests on the locally reviewed requirements, plan, and completed Retinue boundary reviews recorded in `docs/spikes/runtime-orchestrator-boundary.md`.

## Product Boundary

Vela is a Codex Web-like PM-to-PR delivery system.

```txt
PM requirement
  -> Vela workflow stages and artifacts
  -> OpenCode runtime-backed context/planning/execution child sessions
  -> Vela audit / verifier / PR handoff
```

The product source of truth is Vela:

```txt
Task
Stage
TaskEvent
Artifact
ExecutionRun
VerifyReport
PrArtifact
```

OpenCode is a runtime backend. It is not the Vela product protocol.

## Context Boundary

The context stage uses the stronger-lite boundary:

```txt
Vela owns context contract and gate.
OpenCode owns read-only agentic exploration.
```

Vela does:

```txt
build deterministic repo index
match Skill
compute retrieval hints
generate top-k candidate files/surfaces
create read-only child session
derive and overlay permissions
define ContextManifest schema
validate candidate output
persist final artifact
mark downstream stale when upstream changes
```

OpenCode read-only child agent does:

```txt
inspect Vela-provided candidates
use allowed read/glob/grep/list/lsp tools
fill evidence, reasons, symbols/routes/API/model relationships
assess confidence and unknowns
propose missingContextCandidates
return ContextManifestCandidate
```

OpenCode output is never final by itself:

```txt
ContextManifestCandidate
  -> Vela validator
  -> ContextManifest artifact
```

## Read-Only Boundary

Read-only is a runtime permission structure, not a prompt convention.

Vela must not create a generic OpenCode session and merely ask it to be read-only. Vela should create a direct child session with `parentID` and derive permissions from:

```txt
parent session permission rules
parent agent permission rules
requested child agent permission rules from /agent
Vela stage policy overlay
```

Context and planning child sessions:

```txt
allow: read, glob, grep, list, lsp where available
allow optional readonly_git bash: pwd, git status, targeted git diff, git show metadata, git ls-files
deny: edit, write, patch, apply_patch
deny: arbitrary bash
deny: external_directory
deny: doom_loop
deny: interactive question
deny by default: task
deny by default: todowrite
```

Execution child sessions:

```txt
start only from approved ExecutionContract
allow edits inside task worktree according to policy
allow/ask safe test/build/status commands
ask/deny external writes, destructive commands, network-sensitive commands, git commit/push
deny by default: nested task, external_directory, doom_loop
```

## Server Boundary

P0 server ownership:

```txt
Vela API owns OpenCode server lifecycle.
Frontend never talks to OpenCode server.
OpenCodeRunner is the only module that knows OpenCode server URLs, session IDs, permission IDs, and agent metadata.
```

P0 runtime shape:

```txt
one Vela Task
  -> one task worktree
  -> one task-scoped opencode serve process
  -> one optional parent/root relationship session
  -> bounded stage child sessions
```

Avoid OpenCode `SubtaskPartInput` as the default stage runner in P0. Prefer direct child sessions with `parentID` and collect output from the child session itself.

## Implementation Can Start

These interfaces can be scaffolded now:

```txt
Task / TaskEvent / Artifact core types
Stage enum and transition reducer
Skill registry and matcher interface
RequirementSpec schema
RepoIndex interface and deterministic candidate generator
ContextManifestCandidate / ContextManifest schemas
ContextManifest validator
ExecutionContract schema
OpenCodeRunner interface
OpenCode child-session permission derivation helper
Verifier interface
Repo/worktree interface
PR service interface
storage schema for tasks/events/artifacts/model calls
```

First implementation batch should avoid real model complexity. It can use fakes/mocks for model and OpenCode calls while locking contracts and validators.

## Must Wait

These should not be implemented as final product behavior until the corresponding live probes or later gates:

```txt
shared OpenCode server pool
raw frontend-to-OpenCode controls
OpenCode SubtaskPartInput runner
nested OpenCode task topology
OpenCode fork/revert/session-restore replay UI
full historical business-context recall
cross-stack type propagation
```

## Remaining Probe

Before relying on live OpenCode execution beyond mocked adapter tests, run a small probe:

```txt
start task-scoped opencode serve
read /agent metadata
create parent/root session
create read-only child session with derived permissions
verify write attempts are denied or surfaced
send ContextManifestCandidate prompt
create execution child session
collect events, permission requests, diff, and abort behavior
close server cleanly
```

This is an implementation validation step, not a product abstraction blocker.
