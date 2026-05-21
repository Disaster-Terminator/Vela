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
transcript shows OpenCode-derived terminal/execution information
bottom input accepts steering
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

Vela classifies the message and maps it to abort, steering, requirement change, or retry.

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

