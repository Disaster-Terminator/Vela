# Frontend Task Page Shape

## Decision

Vela task pages should follow a Codex Web-like transcript-first shape, not a dashboard-style three-column layout.

The main page is a centered task transcript with a bottom input. Diff and logs live in a closeable, resizable side panel that opens on demand.

## Page Structure

```txt
Top bar
  back
  task title
  repo / branch / diff stats
  archive / share / create PR

Main transcript
  initial requirement card
  clarification messages
  plan confirmation
  execution stream summaries
  permission cards
  final summary
  testing result
  changed-file / diff file array
  bottom input

Resizable review side panel
  Diff
  Logs
```

The side panel should occupy at least half the page when open. The user can close it and resize the boundary between transcript and side panel.

## Running State

While the task is running:

```txt
transcript shows OpenCode-primary-session-derived terminal/execution information
bottom input accepts steering and forwards it unchanged through Vela to the primary session
input action button becomes Stop
permission requests appear inline as cards
runtime/status component can open Logs
```

The user can type natural steering such as:

```txt
stop here
do not change backend
continue
change the implementation direction to ...
```

P0 should avoid a second execution-time Vela reasoning loop. Structured controls
such as Stop, permission responses, Retry, Verify, and Create PR are Vela
commands. Plain execution steering is recorded as a Vela event and forwarded
unchanged to the task's OpenCode primary session. Requirement-changing messages
should ask the user to stop or return to the plan stage.

## Completed State

When the task completes:

```txt
final assistant message appears in transcript
side panel opens automatically
Diff tab is selected by default
input stays available for follow-up
Create PR is visible in the top bar
```

The transcript width visually shifts left because the review panel is open.

## Side Panel Triggers

```txt
Click runtime/status component -> open Logs
Click final changed-file/diff array -> open Diff
Click View Diff button -> open Diff
Click View Logs button -> open Logs
Task completion -> open Diff by default
```

## Boundary

The page can show OpenCode-derived events and controls, but it must not expose raw OpenCode server APIs as the product model.

```txt
input Send/Stop -> Vela API
permission cards -> Vela API
diff/log tabs -> Vela API artifacts/events
Create PR -> Vela API
```

Do not create separate `Chat` and `OpenCode` chat modes. There is one task input with context-aware behavior.

## UI Primitive Source

Use AI Elements / shadcn-style public component patterns as copy-in UI
primitives for the task console, not as Vela's runtime state machine. Vela owns
the DTOs, SSE event model, task lifecycle, and action endpoints.

Adopted P0 primitives:

```txt
PromptInput-like composer shell -> Vela task input / steering input
Message / Conversation-like transcript rows -> TaskPageViewModel.transcript
Tool card -> normalized runtime.tool.* events
Confirmation / form card -> OpenCode question_requested mapped to Vela question endpoint
Permission card -> OpenCode permission_requested mapped to Vela permission endpoint
Diff / log panel -> Vela artifacts and task event logs
```

Rejected coupling:

```txt
@ai-sdk/react chat state as Vela runtime
assistant-ui runtime session ownership
frontend OpenCode SDK/server calls
frontend-held raw OpenCode session, question, or permission ids
whole-app migration from async-code / OpenHands / Cline-like apps
```

The implementation boundary is `apps/web/src/components/*` consuming
`TaskPageViewModel` and `VelaApiEndpoints`. Component code may resemble public
OSS UI patterns, but product state must stay in Vela API DTOs.

## Primary Session Projection

Each task page is a Codex Web-like projection of one OpenCode primary session
bound to the Vela task and worktree. OpenCode subagents or Task-tool calls may
appear in logs as nested activity, but they do not create separate product
conversations.

P0 projection rules:

```txt
homepage submit -> Vela task id -> task page route
clarifying input -> Vela requirement/DSL artifacts
plan confirmation -> Vela DeliveryPlan / ExecutionContract artifacts
executing input -> Vela execution_followup event -> unchanged OpenCode primary-session message
Stop -> Vela abort endpoint -> OpenCode primary-session abort, then process kill fallback
permission card -> Vela permission response -> OpenCode permission API
running logs -> normalized OpenCode primary-session events
Diff side panel -> OpenCode/worktree diff projected as Vela DiffSummary / ChangeArtifact
Create PR -> Vela PR gate only after Vela audit and verifier
```

The user only talks to Vela. During execution, Vela records, filters,
normalizes, and streams primary-session facts rather than rewriting them.
