# OpenCode Runner Spike

## Decision

Use OpenCode as a backend-only runtime adapter, not as the Vela product protocol.

P0 default is one shared attach-first OpenCode server per Vela execution node,
one task worktree, and one OpenCode primary session per Vela task. Within that
primary session, OpenCode-native subagent/Task-tool activity may provide stage
isolation and read-only evidence. A per-task OpenCode server is retained only as
a stronger-isolation fallback/debug mode, not as the default.

## Confirmed API Surface

OpenCode server documentation and SDK source confirm these useful surfaces:

```txt
opencode serve
GET  /event
GET  /agent
GET  /permission
POST /permission/:requestID/reply
POST /session
GET  /session/:id/children
GET  /session/status
POST /session/:id/abort
GET  /session/:id/diff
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
attach to configured server or start managed fallback
create/bind task primary session
send async execution packet
stream events
surface permission requests
respond to permission requests
abort
collect diff
dispose task instance
```

## P0 Lifecycle

For each Vela task:

```txt
1. Create or reuse a task worktree.
2. Attach to the configured OpenCode server or start a managed loopback fallback.
3. Bind every OpenCode request to the task worktree via `x-opencode-directory` or `?directory`.
4. Read OpenCode `/agent` metadata.
5. Create or bind one primary OpenCode session for the task.
6. Send stage prompts, user steering, and the approved ExecutionContract to that primary session with `prompt_async` or message APIs.
7. Allow only policy-approved OpenCode subagent/Task-tool activity inside the primary session lineage.
8. Listen to `/event` for the task directory and read session messages as needed.
9. Translate OpenCode messages/tool/permission events into Vela TaskEvents.
10. Respond to permission requests through the backend bridge.
11. On execution completion, collect `/session/:id/diff` and `/file/status`.
12. Run Vela Verifier independently.
13. Dispose the OpenCode instance for the task directory; only stop a server if Vela started and owns that managed fallback.
```

## Server Lifecycle Rationale

Shared attach-first server is the default because current OpenCode server
semantics are directory-routed per request:

```txt
one worktree
one OpenCode primary session
one request-bound directory
bounded OpenCode-native subagent activity inside the primary session lineage
one task-scoped instance in OpenCode's directory-keyed InstanceStore
```

This avoids repeated server startup, repeated LSP/file watcher allocation, and
port contention. It also matches Retinue's hard-learned lifecycle lesson:
prefer attach when a server is explicitly configured, and start managed fallback
only when the caller owns that lifecycle.

Per-task server remains a fallback/debug option when stronger process isolation
is needed. The adapter must not assume it owns a server that it only attached to.

The adapter still needs live evidence for:

```txt
directory/workspace headers apply consistently to mutating requests
permission IDs are always scoped enough for routing
SSE events include enough task/session identity
cleanup can dispose per-task state without killing other tasks
config/provider changes do not leak across tasks
Vela managed fallback does not conflict with Retinue-managed OpenCode servers
```

## Live Probe Evidence

2026-05-24 local probe:

```bash
pnpm --filter @vela/opencode-runner probe:live
```

Observed against a managed loopback server:

```txt
directory query routing: ok
x-opencode-directory header routing: ok
session isolation across two worktrees: ok
SSE /event connection: ok
abort: ok
instance dispose: ok
session diff for direct git writes: not observed
permission request: skipped because no pending request existed
```

The direct-write diff result is expected: `/session/:id/diff` is session-owned
OpenCode diff, not arbitrary git worktree diff. The real prompt-to-diff path was
validated separately through the Article live demo:

```bash
VELA_SANDBOX_REPO_PATH=/home/raystorm/projects/conduit-realworld-example-app \
VELA_DEMO_SKIP_INSTALL=1 \
VELA_OPENCODE_DEMO_WAIT_MS=120000 \
pnpm --filter @vela/demo-runner demo:live
```

That run reached `verified`, changed only
`frontend/src/routes/Article/Article.jsx`, and produced a passed audit and
verify report. PR creation was skipped in that run, so the full PR gate remains
tracked by the Article E2E issue.

Remaining live evidence still needed before closing the strict probe gate:

```txt
real permission.asked -> Vela approval -> OpenCode reply
child/subagent lineage event identity, if P0 enables OpenCode-native task activity
PR creation on a disposable branch
```

The adapter must enforce these guards before every OpenCode call:

```txt
directory guard:
  the target directory must be the task runtime binding worktree path
  the worktree path must live under the configured VELA_WORKTREE_ROOT
  user/API input never supplies an arbitrary OpenCode directory

session guard:
  taskId resolves to exactly one primary OpenCode session raw ref
  session/message/diff/abort/permission calls use the raw refs from runtime binding only
  frontend never submits raw OpenCode sessionID or permissionID as product state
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
Vela API owns OpenCode access and task instance lifecycle.
Vela owns server process lifecycle only for servers it explicitly starts.
Vela never stops attached servers, including Retinue-managed OpenCode servers.
Frontend never talks to OpenCode server.
OpenCodeRunner is the only module that knows OpenCode server URLs, session IDs, permission IDs, and agent metadata.
```

P0 server shape:

```txt
one Vela Task
  -> one task worktree
  -> one shared or managed-fallback OpenCode server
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
once/always/reject    -> OpenCode permission response API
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
