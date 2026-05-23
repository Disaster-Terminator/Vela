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
  -> one task-bound OpenCode primary session with internal subagent activity
  -> Vela audit / verifier / PR handoff
```

Vela owns the product protocol and gates. The OpenCode primary session is the
execution fact source:

```txt
Task
Stage
TaskEvent
Artifact
ExecutionRun
VerifyReport
PrArtifact
OpenCode primary session raw refs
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
ask the task primary session to use read-only OpenCode explorer/subagent activity when needed
derive and overlay permissions for the primary session and allowed subagent activity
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

Vela must not create a generic OpenCode session outside the task lineage and
merely ask it to be read-only. Vela should bind the task's OpenCode primary
session and allow only OpenCode-native subagent/Task-tool activity whose
permissions are derived from:

```txt
parent session permission rules
parent agent permission rules
requested child agent permission rules from /agent
Vela stage policy overlay
```

Context and planning subagent activity:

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
Vela API owns OpenCode access and task instance lifecycle.
Vela owns server process lifecycle only for servers it explicitly starts.
Vela never stops attached servers, including Retinue-managed OpenCode servers.
Frontend never talks to OpenCode server.
OpenCodeRunner is the only module that knows OpenCode server URLs, session IDs, permission IDs, and agent metadata.
```

P0 runtime shape:

```txt
one Vela Task
  -> one task worktree
  -> one shared attach-first OpenCode server, or managed per-task fallback only when explicitly selected
  -> one OpenCode primary session
  -> bounded OpenCode-native subagent/Task-tool activity inside that primary session lineage
```

Avoid exposing OpenCode `SubtaskPartInput`, child session IDs, or permission IDs
as product-level state. Subagent activity is evidence under the primary session
lineage, not a second Vela task/session.

The OpenCodeRunner adapter must enforce a directory guard and a session guard:

```txt
directory guard:
  requested OpenCode directory == runtime binding worktree path
  runtime binding worktree path is under VELA_WORKTREE_ROOT

session guard:
  raw OpenCode session/permission/message refs are resolved from Vela runtime binding
  API callers cannot choose arbitrary raw OpenCode refs or directories
```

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
OpenCode primary-session permission and subagent-activity policy helper
Verifier interface
Repo/worktree interface
PR service interface
storage schema for tasks/events/artifacts/model calls
```

First implementation batch should avoid real model complexity. It can use fakes/mocks for model and OpenCode calls while locking contracts and validators.

## Must Wait

These should not be implemented as final product behavior until the corresponding live probes or later gates:

```txt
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
attach to configured OpenCode server or start managed loopback fallback
bind every OpenCode request to a throwaway worktree directory
read /agent metadata
create/bind one primary session
ask it to perform read-only exploration with derived permissions/subagent policy
verify write attempts are denied or surfaced
send ContextManifestCandidate prompt
send approved ExecutionContract to the same primary session
collect events, permission requests, diff, and abort behavior
dispose the task instance cleanly
stop only a server process that Vela started and owns
```

This is an implementation validation step, not a product abstraction blocker.
