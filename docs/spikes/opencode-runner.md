# OpenCode Runner Spike

## Decision

Use OpenCode as a backend-only runtime adapter, not as the Vela product protocol.

P0 default is one OpenCode server process per task worktree and one OpenCode
primary session per Vela task. Within that primary session, OpenCode-native
subagent/Task-tool activity may provide stage isolation and read-only evidence.
Shared server pooling is deferred until a separate spike proves directory
binding, permission routing, event demultiplexing, and cleanup are stable enough.

## Confirmed API Surface

OpenCode server documentation and SDK source confirm these useful surfaces:

```txt
opencode serve
GET  /global/event
GET  /agent
POST /session
GET  /session/:id/children
GET  /session/status
POST /session/:id/abort
GET  /session/:id/diff
POST /session/:id/permissions/:permissionID
POST /session/:id/message
POST /session/:id/prompt_async
GET  /file/status
POST /instance/dispose
```

The v2 SDK confirms:

```txt
createOpencodeServer({ hostname, port, signal, timeout, config })
  -> spawns opencode serve
  -> returns { url, close() }
  -> injects OPENCODE_CONFIG_CONTENT

createOpencodeClient({ directory, experimental_workspaceID })
  -> sends x-opencode-directory / x-opencode-workspace
  -> rewrites GET/HEAD requests to directory/workspace query params
```

This is enough for a first adapter around:

```txt
start server
create/bind task primary session
send async execution packet
stream events
surface permission requests
respond to permission requests
abort
collect diff
close server
```

## P0 Lifecycle

For each Vela task:

```txt
1. Create or reuse a task worktree.
2. Start `opencode serve` for that task.
3. Read OpenCode `/agent` metadata.
4. Create or bind one primary OpenCode session for the task.
5. Send stage prompts, user steering, and the approved ExecutionContract to that primary session with `prompt_async` or message APIs.
6. Allow only policy-approved OpenCode subagent/Task-tool activity inside the primary session lineage.
7. Listen to `/global/event`.
8. Translate OpenCode messages/tool/permission events into Vela TaskEvents.
9. Respond to permission requests through the backend bridge.
10. On execution completion, collect `/session/:id/diff` and `/file/status`.
11. Run Vela Verifier independently.
12. Close the OpenCode server process.
```

## Per-Task Server Rationale

Per-task server keeps the first implementation simple:

```txt
one worktree
one OpenCode process
one OpenCode primary session plus bounded subagent activity
one SSE stream
one permission routing target
```

This avoids early coupling to OpenCode's internal workspace/session model and reduces risk of cross-task state leakage.

Shared server remains a P1 optimization. It requires evidence that:

```txt
directory/workspace headers apply consistently to mutating requests
permission IDs are always scoped enough for routing
SSE events include enough task/session identity
cleanup can dispose per-task state without killing other tasks
config/provider changes do not leak across tasks
```

## Adapter Boundary

Frontend and API DTOs must only use Vela types:

```txt
TaskEvent
PermissionRequest
ExecutionStatus
DiffSummary
VerifyReport
PrArtifact
```

OpenCode session/message/part/permission objects may be stored only as raw payloads or raw references for debugging. They must not become replay control state.

The UI can still expose an OpenCode-derived execution panel:

```txt
status
logs
tool events
permission cards
abort
steering input
retry
diff
```

Those controls call Vela API endpoints. They do not call OpenCode server directly.

## Server / Session Boundary

P0 server ownership:

```txt
Vela API owns OpenCode server lifecycle.
Frontend never talks to OpenCode server.
OpenCodeRunner is the only module that knows OpenCode server URLs, session IDs, permission IDs, and agent metadata.
```

P0 server shape:

```txt
one Vela Task
  -> one task worktree
  -> one task-scoped opencode serve process
  -> one OpenCode primary session as execution fact source
  -> zero or more OpenCode-native subagent/Task-tool invocations
```

Primary session usage:

```txt
context/planning:
  Vela sends bounded stage prompt/schema to the primary session
  primary session may invoke read-only Explore/Scout/Plan subagents when allowed
  output is evidence for Vela ContextManifest / DeliveryPlan artifacts

execution:
  Vela sends the approved ExecutionContract to the same primary session
  primary session performs code changes in the task worktree
  output is logs, tool events, permission requests, and diff evidence
```

The primary session is the execution fact source. Vela's TaskEvent and Artifact
store is the product projection and gate over those facts, not an independent
execution transcript.

Avoid exposing OpenCode `SubtaskPartInput`, child session IDs, or permission IDs
as product-level state. If the primary session invokes a subagent, Vela records
the activity as raw evidence and normalized events under the same task runtime
lineage.

## Permission Bridge

OpenCode permission requests map to Vela permission requests:

```txt
OpenCode permissionID -> Vela PermissionRequest.backendPermissionId
tool/input summary    -> user-facing risk card
allow/reject decision -> OpenCode permission response API
```

P0 policy:

```txt
edits inside worktree: allow
safe test/build/status commands: allow
external directory writes: ask or deny
git push / destructive commands: ask or deny
```

## Subagent Activity Permission Derivation

P0 should mirror the Retinue-derived OpenCode subagent permission strategy
instead of inventing a parallel permission model. These permissions constrain
activity inside the task's primary session lineage; they do not create separate
Vela product sessions.

Derived inputs:

```txt
parent session permission rules
parent agent permission rules
requested child agent permission rules from /agent
Vela stage policy overlay
```

Read-only subagent activity:

```txt
allow: read, glob, grep, list, lsp if available
allow optional readonly_git bash: pwd, git status, targeted git diff, git show metadata, git ls-files
deny: edit, write, patch, apply_patch
deny: task unless explicitly enabled by Vela topology
deny: todowrite unless both child agent and Vela stage policy allow it
deny: external_directory
deny: doom_loop
deny: interactive question
deny: arbitrary bash
```

Execution activity:

```txt
allow: edit/write inside task worktree as constrained by ExecutionContract
allow/ask: safe test/build/status commands according to policy
ask/deny: external directory, network-sensitive, destructive, git commit/push
deny by default: nested task, external_directory, doom_loop
```

Prompt text can repeat the read-only contract, but prompt text is defense-in-depth only. The actual boundary is the OpenCode child-session permission list.

## Still Needs Live Probe

Before Phase 1 implementation relies on this adapter, run a tiny live probe against a throwaway repo:

```txt
start opencode serve on an explicit port
create a session
send prompt_async
observe /global/event shape
trigger or simulate one permission request
respond to permission
collect diff
abort and close
```

The docs/source confirm the API surface; the live probe confirms event payload shape and routing details.

Related boundary note: `docs/spikes/opencode-control-surface.md`.
