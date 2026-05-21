# OpenCode Runner Spike

## Decision

Use OpenCode as a backend-only execution adapter, not as the Vela product protocol.

P0 default is one OpenCode server process per task worktree. Shared server pooling is deferred until a separate spike proves directory binding, permission routing, event demultiplexing, and cleanup are stable enough.

## Confirmed API Surface

OpenCode server documentation and SDK source confirm these useful surfaces:

```txt
opencode serve
GET  /global/event
POST /session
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
create session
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
3. Create one OpenCode session.
4. Send the execution packet with `prompt_async`.
5. Listen to `/global/event`.
6. Translate OpenCode messages/tool/permission events into Vela TaskEvents.
7. Respond to permission requests through the backend bridge.
8. On completion, collect `/session/:id/diff` and `/file/status`.
9. Run Vela Verifier independently.
10. Close the OpenCode server process.
```

## Per-Task Server Rationale

Per-task server keeps the first implementation simple:

```txt
one worktree
one OpenCode process
one primary session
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
