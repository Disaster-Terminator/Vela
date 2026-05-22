# OpenCode Control Surface Boundary

## Decision

Vela should expose a Vela-owned control surface that is derived from OpenCode state, not a raw OpenCode console and not a full TUI clone.

Recommended topology:

```txt
Vela Task / PM-to-PR shell
  -> Vela Control Plane
    -> OpenCodeRunner adapter
      -> one task worktree
      -> one OpenCode primary session

OpenCode events
  -> OpenCodeRunner adapter
    -> Vela event mirror / artifact gate
      -> Vela UI task transcript, logs, permissions, diff, PR gate
```

The UI may show OpenCode-derived state and offer direct-feeling controls, but every action still goes through Vela API so Vela can preserve task state, artifacts, permissions, validation, and PR handoff.

The primary OpenCode session is the execution fact source for the Vela task.
Vela must not run a second execution-time reasoning loop over the same events.
It mechanically indexes, normalizes, persists, and gates OpenCode facts. Any
OpenCode subagents or Task-tool invocations are internal activity under the
primary session lineage, not separate product-level sessions.

Retinue product review re-runs agreed with this option over the two extremes:

```txt
A. frontend directly controls OpenCode server
B. Vela chat fully hides OpenCode
C. Vela control plane + OpenCode-derived execution console
```

The recommended P0 is C. Vela owns the PM-to-PR state machine and artifact pipeline; OpenCode remains visible as the execution runner through logs, status, diff, permissions, abort, retry, and steering controls.

## Why Not Raw Frontend-to-OpenCode

Raw frontend access to OpenCode server would make the product feel immediate, but it breaks the core Vela boundary:

```txt
frontend imports OpenCode types
frontend knows OpenCode session IDs and permission IDs as product state
Vela cannot reliably classify steering vs requirement changes
Vela replay/verification/PR artifacts become secondary to OpenCode session state
```

That is the path most likely to be judged an OpenCode wrapper.

## What P0 Should Expose

P0 should expose these OpenCode-derived controls through Vela API:

```txt
View execution status
View OpenCode message/tool event stream as logs
View pending permission request
Approve permission once
Approve permission always for the suggested pattern
Reject permission, optionally with feedback
Abort current execution
Send execution follow-up / steering message
Run Vela verifier
Retry execution as a new Vela execution run
View diff collected from OpenCode
```

These feel like direct operation, but the frontend calls Vela endpoints such as:

```txt
POST /api/tasks/:id/messages
POST /api/tasks/:id/execution/abort
POST /api/tasks/:id/permissions/:permissionId/respond
POST /api/tasks/:id/execution/steer
POST /api/tasks/:id/retry
GET  /api/tasks/:id/events
GET  /api/tasks/:id/logs
GET  /api/tasks/:id/diff
```

## What P0 Should Not Expose

Do not expose these as raw user-facing controls in P0:

```txt
arbitrary OpenCode /session/:id/message
raw OpenCode command/shell endpoints
raw session delete
raw share/unshare
raw OpenCode config/provider mutation
raw workspace/session-restore
direct OpenCode fork/revert/unrevert buttons
frontend-held OpenCode sessionID / permissionID as stable product identifiers
```

They may be available in an admin/debug log panel as raw references, but not as primary product controls.

## Steering Semantics

User steering enters through the Vela task input.

P0 uses deterministic routing rather than a heavy natural-language classifier:

```txt
permission_response:
  call OpenCode permission reply through adapter

execution_followup:
  record the user text as a Vela execution_followup event
  forward the message body unchanged to the task's active OpenCode primary session under current worktree and permission policy

requirement_change:
  do not pass straight to OpenCode
  ask the user to stop execution and return to requirement/plan stage
  then update requirement/plan artifacts and mark downstream artifacts stale

cancel:
  call OpenCode abort on the task's primary session; if graceful abort fails,
  kill the task-scoped OpenCode runtime process and mark the Vela task cancelled
  while preserving worktree, logs, partial diff, and artifacts

retry:
  create a new Vela execution_run
```

This preserves Codex Web-like steering while still keeping Vela as the control plane. P1 may add richer intent classification, but P0 should not silently rewrite accepted requirement or plan artifacts during an active execution run.

## OpenCode Rollback / Replay Evidence

OpenCode exposes useful session-level recovery APIs:

```txt
POST /session/:id/fork
POST /session/:id/revert
POST /session/:id/unrevert
GET  /session/:id/diff?messageID=
POST /experimental/workspace/:id/session-restore
```

The SDK documents `sessionRestore` as replaying a session's sync events into a target workspace. This is useful, but it is explicitly workspace/session-level behavior, not Vela's product-level replay.

## Replay Boundary

P0 should not promise full checkpoint replay.

P0 required:

```txt
artifact versions are persisted
execution can be aborted
verify can be rerun
failed/cancelled execution can be retried as a new execution_run
OpenCode diff/logs/messages are stored as evidence
```

P0 optional / debug only:

```txt
OpenCode session fork
OpenCode message revert/unrevert
OpenCode experimental session-restore
```

P1 can evaluate whether OpenCode fork/revert/session-restore should power a richer replay UI. Until then, Vela replay should mean:

```txt
new Vela execution_run
known artifact inputs
task worktree policy decided by Vela
new or controlled OpenCode session
independent Vela verifier
```

## Retinue Note

Retinue was attempted for cross-checking this decision on 2026-05-21.

Useful evidence:

```txt
vela-control-surface-product-review-rerun: completed
codexweb-analogy-control-review-rerun: completed
```

Both supported the C-style product boundary: task lifecycle controls and OpenCode-derived execution visibility, without raw frontend-to-OpenCode API exposure.

Not used as evidence:

```txt
opencode-control-surface-research-rerun
```

That source-reading child stalled on a malformed read tool call. Local OpenCode docs and SDK/source inspection are the source evidence for the API list above.
